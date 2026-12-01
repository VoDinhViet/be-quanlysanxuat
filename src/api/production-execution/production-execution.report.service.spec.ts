import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { vnToday } from '../../common/utils/time';
import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  OperationType,
  productionJobOperationReportFiles,
  productionJobOperationReports,
  productionJobOperations,
  ProductionJobBomItemType,
  ProductionJobStatus,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainableMock } from '../../test-utils/chainable-mock';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type';
import { FilesService } from '../files/files.service';
import { OperationAccessService } from '../operations/operation-access.service';
import { closeJobIfFinalAssemblyDone } from '../production-jobs/production-jobs.query';
import { ProductionJobsService } from '../production-jobs/production-jobs.service';
import { ProductionExecutionService } from './production-execution.service';

// `ProductionJobsService` kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
jest.mock('../production-jobs/production-jobs.service', () => ({
  ProductionJobsService: class {},
}));
jest.mock('../production-jobs/production-jobs.query', () => ({
  ...jest.requireActual<object>('../production-jobs/production-jobs.query'),
  closeJobIfFinalAssemblyDone: jest.fn(),
}));

const jobOperationId = 'job-operation-id';
const operationId = 'operation-id';
const productionJobId = 'production-job-id';
const payload = {
  sub: 'credential-id',
  userId: 'reporter-user-id',
} as JwtPayloadType;

const storedOperation = (
  overrides: {
    type?: OperationType;
    jobStatus?: ProductionJobStatus;
    itemType?: ProductionJobBomItemType;
    plannedQuantity?: number;
  } = {},
) => ({
  id: jobOperationId,
  operationId,
  productionJobId,
  type: overrides.type ?? OperationType.INHOUSE,
  // Số đã cộng dồn ở bản đọc trước giao dịch cố tình lệch với bản khoá để thấy service dùng bản khoá.
  completedQuantity: 999,
  rejectedQuantity: 999,
  bomItem: {
    itemType: overrides.itemType ?? ProductionJobBomItemType.COMPONENT,
    plannedQuantity: overrides.plannedQuantity ?? 10,
  },
  productionJob: {
    status: overrides.jobStatus ?? ProductionJobStatus.IN_PROGRESS,
  },
});

const lockedOperation = (
  overrides: {
    completedQuantity?: number;
    rejectedQuantity?: number;
    completedDate?: string | null;
  } = {},
) => ({
  id: jobOperationId,
  completedQuantity: overrides.completedQuantity ?? 0,
  rejectedQuantity: overrides.rejectedQuantity ?? 0,
  completedDate: overrides.completedDate ?? null,
});

describe('ProductionExecutionService createJobOperationReport', () => {
  let service: ProductionExecutionService;
  let operationAccess: { assertCanAccess: jest.Mock };
  let filesService: { linkFiles: jest.Mock };
  let findOperation: jest.Mock;
  let mockDb: {
    select: jest.Mock;
    transaction: jest.Mock;
    query: { productionJobOperations: { findFirst: jest.Mock } };
  };
  let lockModes: unknown[];
  let lockedRows: unknown[];
  let reportInsertValues: jest.Mock;
  let fileInsertValues: jest.Mock;
  let operationUpdateSet: jest.Mock;
  let tx: { select: jest.Mock; insert: jest.Mock; update: jest.Mock };
  let callOrder: string[];

  const report = (
    body: Partial<{
      completedQuantityDelta: number;
      rejectedQuantityDelta: number;
      note: string;
      imageFileIds: string[];
    }> = {},
  ) => ({ completedQuantityDelta: 4, ...body });

  beforeEach(async () => {
    lockModes = [];
    lockedRows = [lockedOperation()];
    callOrder = [];
    reportInsertValues = jest.fn(() => ({
      returning: () => Promise.resolve([{ id: 'report-id' }]),
    }));
    fileInsertValues = jest.fn(() => Promise.resolve());
    operationUpdateSet = jest.fn(() => ({
      where: () => {
        callOrder.push('update');
        return Promise.resolve();
      },
    }));

    tx = {
      select: jest.fn(() => ({
        from: () => ({
          where: () => ({
            for: (mode: unknown) => {
              lockModes.push(mode);
              return Promise.resolve(lockedRows);
            },
          }),
        }),
      })),
      insert: jest.fn((table: unknown) => ({
        values:
          table === productionJobOperationReportFiles
            ? fileInsertValues
            : reportInsertValues,
      })),
      update: jest.fn(() => ({ set: operationUpdateSet })),
    };
    findOperation = jest.fn().mockResolvedValue(storedOperation());
    mockDb = {
      // Đếm công đoạn chưa xong của gate `E210`: mặc định không còn công đoạn nào dở.
      select: chainableMock([{ total: 0 }]),
      transaction: jest.fn((callback: (executor: unknown) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
      query: { productionJobOperations: { findFirst: findOperation } },
    };
    operationAccess = {
      assertCanAccess: jest.fn().mockResolvedValue(undefined),
    };
    filesService = { linkFiles: jest.fn().mockResolvedValue(undefined) };
    (closeJobIfFinalAssemblyDone as jest.Mock).mockReset();
    (closeJobIfFinalAssemblyDone as jest.Mock).mockImplementation(() => {
      callOrder.push('closeJob');
      return Promise.resolve();
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionExecutionService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: filesService },
        { provide: OperationAccessService, useValue: operationAccess },
        { provide: ProductionJobsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionExecutionService);
  });

  const submit = (body: Parameters<typeof report>[0] = {}) =>
    service.createJobOperationReport(jobOperationId, report(body), payload);

  const failureOf = async (pending: Promise<unknown>) => {
    try {
      await pending;
    } catch (error) {
      const exception = error as AppException;
      const body = exception.getResponse() as {
        errorCode?: string;
        message?: string;
      };
      return {
        status: exception.getStatus(),
        errorCode: body.errorCode,
        message: body.message,
      };
    }
    throw new Error('expected the call to throw');
  };

  const expectRejected = async (
    pending: Promise<unknown>,
    errorCode: ErrorCode,
    status: HttpStatus,
  ) => {
    expect(await failureOf(pending)).toMatchObject({ errorCode, status });
  };

  const expectNothingWritten = () => {
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(closeJobIfFinalAssemblyDone).not.toHaveBeenCalled();
  };

  describe('checks before the transaction', () => {
    it('rejects an unknown job operation with E091 (404) before any access check', async () => {
      findOperation.mockResolvedValue(undefined);

      await expectRejected(submit(), ErrorCode.E091, HttpStatus.NOT_FOUND);

      expect(operationAccess.assertCanAccess).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('checks access against the catalogue operation of the job operation', async () => {
      await submit();

      expect(operationAccess.assertCanAccess).toHaveBeenCalledWith(
        payload,
        operationId,
      );
    });

    it('stops with E279 (403) when the operation is not assigned to the caller', async () => {
      operationAccess.assertCanAccess.mockRejectedValue(
        new AppException(ErrorCode.E279, HttpStatus.FORBIDDEN),
      );

      await expectRejected(submit(), ErrorCode.E279, HttpStatus.FORBIDDEN);

      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('checks access before the outsource and job status rules', async () => {
      findOperation.mockResolvedValue(
        storedOperation({
          type: OperationType.OUTSOURCE,
          jobStatus: ProductionJobStatus.PENDING,
        }),
      );
      operationAccess.assertCanAccess.mockRejectedValue(
        new AppException(ErrorCode.E279, HttpStatus.FORBIDDEN),
      );

      await expectRejected(submit(), ErrorCode.E279, HttpStatus.FORBIDDEN);
    });

    it('refuses to report by hand on an OUTSOURCE operation with E260 (409)', async () => {
      findOperation.mockResolvedValue(
        storedOperation({ type: OperationType.OUTSOURCE }),
      );

      await expectRejected(submit(), ErrorCode.E260, HttpStatus.CONFLICT);

      expectNothingWritten();
    });

    it('checks OUTSOURCE before the job status', async () => {
      findOperation.mockResolvedValue(
        storedOperation({
          type: OperationType.OUTSOURCE,
          jobStatus: ProductionJobStatus.PENDING,
        }),
      );

      await expectRejected(submit(), ErrorCode.E260, HttpStatus.CONFLICT);
    });

    it.each([
      ProductionJobStatus.PENDING,
      ProductionJobStatus.WAITING_QC,
      ProductionJobStatus.WAITING_DELIVERY,
      ProductionJobStatus.COMPLETED,
    ])(
      'rejects a report while the job is %s with E087 (409)',
      async (status) => {
        findOperation.mockResolvedValue(storedOperation({ jobStatus: status }));

        await expectRejected(submit(), ErrorCode.E087, HttpStatus.CONFLICT);

        expect(filesService.linkFiles).not.toHaveBeenCalled();
        expectNothingWritten();
      },
    );

    it('rejects a report with both deltas at zero with E256 (400) and a message', async () => {
      expect(await failureOf(submit({ completedQuantityDelta: 0 }))).toEqual({
        errorCode: ErrorCode.E256,
        status: HttpStatus.BAD_REQUEST,
        message: 'Vui lòng nhập SL đạt hoặc SL không đạt lớn hơn 0.',
      });

      expectNothingWritten();
    });

    it('treats an explicit rejected delta of 0 like a missing one', async () => {
      await expectRejected(
        submit({ completedQuantityDelta: 0, rejectedQuantityDelta: 0 }),
        ErrorCode.E256,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('checks the job status before the zero deltas', async () => {
      findOperation.mockResolvedValue(
        storedOperation({ jobStatus: ProductionJobStatus.COMPLETED }),
      );

      await expectRejected(
        submit({ completedQuantityDelta: 0 }),
        ErrorCode.E087,
        HttpStatus.CONFLICT,
      );
    });
  });

  describe('final assembly gate (E210)', () => {
    const finalAssembly = () =>
      storedOperation({ itemType: ProductionJobBomItemType.FG });

    it('blocks the FG operation while other parts still have unfinished operations', async () => {
      findOperation.mockResolvedValue(finalAssembly());
      mockDb.select = chainableMock([{ total: 2 }]);

      await expectRejected(submit(), ErrorCode.E210, HttpStatus.BAD_REQUEST);

      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('opens the FG operation once no other operation is pending', async () => {
      findOperation.mockResolvedValue(finalAssembly());

      await submit();

      expect(mockDb.select).toHaveBeenCalledTimes(1);
      expect(tx.insert).toHaveBeenCalled();
    });

    it.each([
      ProductionJobBomItemType.COMPONENT,
      ProductionJobBomItemType.DIRECT,
    ])('does not count pending operations for a %s part', async (itemType) => {
      findOperation.mockResolvedValue(storedOperation({ itemType }));
      mockDb.select = chainableMock([{ total: 5 }]);

      await submit();

      expect(mockDb.select).not.toHaveBeenCalled();
      expect(tx.insert).toHaveBeenCalled();
    });

    it('closes the job through closeJobIfFinalAssemblyDone inside the transaction, after the update', async () => {
      findOperation.mockResolvedValue(finalAssembly());

      await submit();

      expect(closeJobIfFinalAssemblyDone).toHaveBeenCalledTimes(1);
      expect(closeJobIfFinalAssemblyDone).toHaveBeenCalledWith(
        tx,
        productionJobId,
      );
      expect(callOrder).toEqual(['update', 'closeJob']);
    });

    it('does not try to close the job for a non-FG part', async () => {
      await submit();

      expect(closeJobIfFinalAssemblyDone).not.toHaveBeenCalled();
    });

    it('does not close the job when the transaction rejects the quantity', async () => {
      findOperation.mockResolvedValue(finalAssembly());
      lockedRows = [lockedOperation({ completedQuantity: 8 })];

      await expectRejected(
        submit({ completedQuantityDelta: 3 }),
        ErrorCode.E256,
        HttpStatus.BAD_REQUEST,
      );

      expect(closeJobIfFinalAssemblyDone).not.toHaveBeenCalled();
    });
  });

  describe('evidence files', () => {
    it('links the files before opening the transaction', async () => {
      const imageFileIds = ['file-1', 'file-2'];
      mockDb.transaction.mockImplementation(
        (callback: (executor: unknown) => unknown) => {
          callOrder.push('transaction');
          return Promise.resolve(callback(tx));
        },
      );
      filesService.linkFiles.mockImplementation(() => {
        callOrder.push('linkFiles');
        return Promise.resolve();
      });

      await submit({ imageFileIds });

      expect(filesService.linkFiles).toHaveBeenCalledWith(imageFileIds);
      expect(callOrder.slice(0, 2)).toEqual(['linkFiles', 'transaction']);
    });

    it.each([undefined, []])(
      'does not link or attach anything for imageFileIds = %j',
      async (imageFileIds) => {
        await submit({ imageFileIds });

        expect(filesService.linkFiles).not.toHaveBeenCalled();
        expect(fileInsertValues).not.toHaveBeenCalled();
      },
    );

    it('attaches every file to the new report', async () => {
      await submit({ imageFileIds: ['file-1', 'file-2'] });

      expect(fileInsertValues).toHaveBeenCalledWith([
        { reportId: 'report-id', fileId: 'file-1' },
        { reportId: 'report-id', fileId: 'file-2' },
      ]);
    });

    it('stops with the error of linkFiles and writes nothing', async () => {
      filesService.linkFiles.mockRejectedValue(
        new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND),
      );

      await expectRejected(
        submit({ imageFileIds: ['missing-file'] }),
        ErrorCode.E042,
        HttpStatus.NOT_FOUND,
      );

      expectNothingWritten();
    });
  });

  describe('accumulating the quantities', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-01T03:00:00Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('locks the job operation row for update', async () => {
      await submit();

      expect(lockModes).toEqual(['update']);
    });

    it('rejects with E091 (404) when the row is gone by the time it is locked', async () => {
      lockedRows = [];

      await expectRejected(submit(), ErrorCode.E091, HttpStatus.NOT_FOUND);

      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('adds the deltas to the locked quantities, not to the earlier read', async () => {
      lockedRows = [
        lockedOperation({ completedQuantity: 2, rejectedQuantity: 1 }),
      ];

      await submit({ completedQuantityDelta: 3, rejectedQuantityDelta: 2 });

      expect(operationUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ completedQuantity: 5, rejectedQuantity: 3 }),
      );
    });

    it('records the report with its own deltas, the VN date and the caller user id', async () => {
      await submit({
        completedQuantityDelta: 4,
        rejectedQuantityDelta: 1,
        note: 'Ca sáng',
      });

      expect(tx.insert).toHaveBeenCalledWith(productionJobOperationReports);
      expect(reportInsertValues).toHaveBeenCalledWith({
        productionJobOperationId: jobOperationId,
        completedQuantityDelta: 4,
        rejectedQuantityDelta: 1,
        completedDate: vnToday(),
        note: 'Ca sáng',
        createdBy: 'reporter-user-id',
      });
    });

    it('defaults a missing rejected delta to 0 in both the report and the total', async () => {
      lockedRows = [lockedOperation({ rejectedQuantity: 3 })];

      await submit({ completedQuantityDelta: 4 });

      expect(reportInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({ rejectedQuantityDelta: 0 }),
      );
      expect(operationUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ rejectedQuantity: 3 }),
      );
    });

    it('updates the job operation row and stamps lastReportedAt', async () => {
      await submit();

      expect(tx.update).toHaveBeenCalledWith(productionJobOperations);
      expect(operationUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({
          lastReportedAt: new Date('2026-12-01T03:00:00Z'),
        }),
      );
    });

    it('accepts a report that only adds rejected quantity', async () => {
      await submit({ completedQuantityDelta: 0, rejectedQuantityDelta: 2 });

      expect(reportInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          completedQuantityDelta: 0,
          rejectedQuantityDelta: 2,
        }),
      );
      expect(operationUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ completedQuantity: 0, rejectedQuantity: 2 }),
      );
    });

    it('does not cap the rejected quantity by the planned quantity', async () => {
      findOperation.mockResolvedValue(storedOperation({ plannedQuantity: 3 }));
      lockedRows = [lockedOperation({ rejectedQuantity: 5 })];

      await submit({ completedQuantityDelta: 1, rejectedQuantityDelta: 2 });

      expect(operationUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ rejectedQuantity: 7 }),
      );
    });

    describe('completion', () => {
      it('leaves completedDate empty while the passed quantity is below the plan', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 3 })];

        await submit({ completedQuantityDelta: 6 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({
            completedQuantity: 9,
            completedDate: null,
          }),
        );
      });

      it('sets completedDate to the VN date when the plan is reached exactly', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 6 })];

        await submit({ completedQuantityDelta: 4 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({
            completedQuantity: 10,
            completedDate: vnToday(),
          }),
        );
      });

      it('rejects a passed quantity above the plan with E256 (400) and writes nothing', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 8 })];

        expect(await failureOf(submit({ completedQuantityDelta: 3 }))).toEqual({
          errorCode: ErrorCode.E256,
          status: HttpStatus.BAD_REQUEST,
          message: 'SL hoàn thành không được vượt quá SL kế hoạch.',
        });

        expect(tx.insert).not.toHaveBeenCalled();
        expect(tx.update).not.toHaveBeenCalled();
      });

      it('takes the planned quantity from the part of the job operation', async () => {
        findOperation.mockResolvedValue(
          storedOperation({ plannedQuantity: 100 }),
        );

        await submit({ completedQuantityDelta: 60 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({
            completedQuantity: 60,
            completedDate: null,
          }),
        );
      });

      it('absorbs float noise: 0.1 + 0.2 reaches a plan of 0.3', async () => {
        findOperation.mockResolvedValue(
          storedOperation({ plannedQuantity: 0.3 }),
        );
        lockedRows = [lockedOperation({ completedQuantity: 0.1 })];

        await submit({ completedQuantityDelta: 0.2 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({ completedDate: vnToday() }),
        );
      });

      it('rounds to 3 decimals: 10.0004 still counts as reaching a plan of 10', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 5 })];

        await submit({ completedQuantityDelta: 5.0004 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({ completedDate: vnToday() }),
        );
      });

      it('rounds to 3 decimals: 10.0006 is above the plan of 10', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 5 })];

        await expectRejected(
          submit({ completedQuantityDelta: 5.0006 }),
          ErrorCode.E256,
          HttpStatus.BAD_REQUEST,
        );
      });

      it('rounds to 3 decimals: 9.9996 reaches a plan of 10', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 5 })];

        await submit({ completedQuantityDelta: 4.9996 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({ completedDate: vnToday() }),
        );
      });

      it('accepts a later report that only adds rejected quantity at the full plan', async () => {
        lockedRows = [lockedOperation({ completedQuantity: 10 })];

        await submit({ completedQuantityDelta: 0, rejectedQuantityDelta: 1 });

        expect(tx.update).toHaveBeenCalled();
      });

      it('keeps the first completedDate when only rejected quantity is added at the full plan', async () => {
        lockedRows = [
          lockedOperation({
            completedQuantity: 10,
            completedDate: '2026-11-20',
          }),
        ];

        await submit({ completedQuantityDelta: 0, rejectedQuantityDelta: 1 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({
            completedQuantity: 10,
            rejectedQuantity: 1,
            completedDate: '2026-11-20',
          }),
        );
      });

      it('stamps today when the plan is reached and no completedDate was set yet', async () => {
        lockedRows = [
          lockedOperation({ completedQuantity: 6, completedDate: null }),
        ];

        await submit({ completedQuantityDelta: 4 });

        expect(operationUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({ completedDate: vnToday() }),
        );
      });
    });
  });
});
