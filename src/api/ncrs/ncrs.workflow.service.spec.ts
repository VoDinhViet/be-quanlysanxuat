// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto.js';
import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ncrCostLines,
  NcrCostKind,
  ncrLogs,
  NcrLogAction,
  NcrOriginType,
  ncrs,
  NcrStatus,
  NcrType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { buildJobPlan } from '../production-jobs/production-job-snapshot.query.js';
import { FilesService } from '../files/files.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { CreateNcrReqDto } from './dto/create-ncr.req.dto.js';
import { UpdateNcrReqDto } from './dto/update-ncr.req.dto.js';
import { NcrsService } from './ncrs.service.js';

// `ProductionJobsService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));
vi.mock('../production-jobs/production-job-snapshot.query.js', () => ({
  buildJobPlan: vi.fn(),
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const ncrId = 'ncr-id';
const userId = 'user-id';
const departmentId = 'department-id';
const customerId = 'customer-id';

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

const ncrRow = (overrides: Record<string, unknown> = {}) => ({
  id: ncrId,
  code: 'NCR-2026-00001',
  type: NcrType.INTERNAL,
  originType: NcrOriginType.MANUAL,
  status: NcrStatus.OPEN,
  itemId: 'item-id',
  orderId: 'order-id',
  productionJobId: 'job-id',
  departmentId: departmentId as string | null,
  ngQty: 10,
  reworkQty: 0,
  remakeQty: 0,
  reworkOperationIds: [] as string[],
  rootCause: 'Sai dung sai' as string | null,
  correctiveAction: 'Chỉnh khuôn' as string | null,
  ...overrides,
});

const statusesExcept = (...allowed: NcrStatus[]) =>
  Object.values(NcrStatus).filter((status) => !allowed.includes(status));

describe('NcrsService workflow', () => {
  let service: NcrsService;
  let findNcr: Mock;
  let findItem: Mock;
  let inserts: { table: unknown; values: unknown }[];
  let updates: { table: unknown; set: Record<string, unknown> }[];
  let tx: { insert: Mock; update: Mock; delete: Mock };
  let mockDb: { transaction: Mock };

  const logsWritten = () =>
    inserts
      .filter((insert) => insert.table === ncrLogs)
      .map((insert) => insert.values as Record<string, unknown>);
  const ncrUpdates = () =>
    updates.filter((update) => update.table === ncrs).map((u) => u.set);

  beforeEach(async () => {
    vi.clearAllMocks();
    inserts = [];
    updates = [];
    findNcr = vi.fn();
    findItem = vi.fn().mockResolvedValue({ id: 'item-id' });
    tx = {
      insert: vi.fn((table: unknown) => ({
        values: vi.fn((values: unknown) => {
          inserts.push({ table, values });
          return chainable([{ id: 'new-ncr-id' }]) as unknown;
        }),
      })),
      update: vi.fn((table: unknown) => ({
        set: vi.fn((set: Record<string, unknown>) => {
          updates.push({ table, set });
          return chainable([{ id: ncrId }]) as unknown;
        }),
      })),
      delete: vi.fn(() => ({ where: vi.fn() })),
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    (generateDocumentCode as Mock).mockResolvedValue('NCR-2026-00009');

    const moduleRef = await Test.createTestingModule({
      providers: [
        NcrsService,
        { provide: FilesService, useValue: {} },
        {
          provide: getDrizzleToken(),
          useValue: {
            ...mockDb,
            query: {
              ncrs: { findFirst: findNcr },
              items: { findFirst: findItem },
            },
          },
        },
        { provide: ProductionJobsService, useValue: { createJobs: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(NcrsService);
  });

  describe('createNcr', () => {
    const create = (reqDto: Partial<CreateNcrReqDto>) =>
      service.createNcr(
        {
          type: NcrType.INTERNAL,
          itemId: 'item-id',
          ...reqDto,
        },
        userId,
      );

    it('rejects an unknown item with 404 E007 and writes nothing', async () => {
      findItem.mockResolvedValue(undefined);

      expect(await errorOf(create({}))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E007,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('creates an internal NCR as a manual OPEN NCR with a generated code and a log', async () => {
      await create({
        orderId: 'order-id',
        productionJobId: 'job-id',
        ngQty: 7,
        defectDescription: 'Trầy bề mặt',
      });

      expect(generateDocumentCode).toHaveBeenCalledWith(
        tx,
        DocumentType.NCR,
        expect.any(Number),
      );
      expect(inserts[0]).toEqual({
        table: ncrs,
        values: {
          code: 'NCR-2026-00009',
          type: NcrType.INTERNAL,
          originType: NcrOriginType.MANUAL,
          itemId: 'item-id',
          customerId: undefined,
          orderId: 'order-id',
          productionJobId: 'job-id',
          departmentId: undefined,
          ngQty: 7,
          defectDescription: 'Trầy bề mặt',
          createdBy: userId,
        },
      });
      expect(logsWritten()).toEqual([
        {
          ncrId: 'new-ncr-id',
          action: NcrLogAction.CREATED,
          content: 'Tạo NCR',
          performedBy: userId,
        },
      ]);
    });

    it('defaults ngQty to 0 when the request omits it', async () => {
      await create({});

      expect((inserts[0].values as { ngQty: number }).ngQty).toBe(0);
    });

    it('creates a customer NCR when both customer and department are given', async () => {
      await create({ type: NcrType.CUSTOMER, customerId, departmentId });

      expect(inserts[0].values).toMatchObject({
        type: NcrType.CUSTOMER,
        customerId,
        departmentId,
        originType: NcrOriginType.MANUAL,
      });
    });

    it('rejects a customer NCR without a customer with 400 E304 and writes nothing', async () => {
      expect(
        await errorOf(create({ type: NcrType.CUSTOMER, departmentId })),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E304 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(inserts).toHaveLength(0);
    });

    it('rejects a customer NCR without a department with 400 E302 and writes nothing', async () => {
      expect(
        await errorOf(create({ type: NcrType.CUSTOMER, customerId })),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E302 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('reports the missing customer before the missing department', async () => {
      expect(await errorOf(create({ type: NcrType.CUSTOMER }))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E304,
      });
    });
  });

  describe('updateNcr', () => {
    const update = (reqDto: Partial<UpdateNcrReqDto>) =>
      service.updateNcr(ncrId, reqDto, userId);

    it('rejects an unknown NCR with 404 E300 and writes nothing', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(update({ rootCause: 'x' }))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each(statusesExcept(NcrStatus.OPEN, NcrStatus.REJECTED))(
      'rejects editing an NCR in %s with 409 E301',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(await errorOf(update({ rootCause: 'x' }))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expect(updates).toHaveLength(0);
      },
    );

    it('rejects a rework operation outside the routing of the item with 400 E345', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.OPEN }));
      (buildJobPlan as Mock).mockResolvedValue({
        operations: [{ operationId: 'op-1', code: 'CUT', name: 'Cắt' }],
      });

      expect(
        await errorOf(update({ reworkOperationIds: ['op-1', 'op-unknown'] })),
      ).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E345,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([NcrStatus.OPEN, NcrStatus.REJECTED])(
      'saves the analysis of an NCR in %s and logs UPDATED',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));
        (buildJobPlan as Mock).mockResolvedValue({
          operations: [{ operationId: 'op-1', code: 'CUT', name: 'Cắt' }],
        });

        await update({
          rootCause: 'Mòn dao',
          correctiveAction: 'Thay dao',
          preventiveAction: 'Kiểm dao mỗi ca',
          defectDescription: 'Lệch size',
          departmentId: 'other-department-id',
          reworkOperationIds: ['op-1'],
          reworkQty: 4,
          remakeQty: 3,
        });

        expect(ncrUpdates()).toEqual([
          {
            ngQty: 10,
            reworkQty: 4,
            remakeQty: 3,
            defectDescription: 'Lệch size',
            rootCause: 'Mòn dao',
            correctiveAction: 'Thay dao',
            preventiveAction: 'Kiểm dao mỗi ca',
            departmentId: 'other-department-id',
            reworkOperationIds: ['op-1'],
          },
        ]);
        expect(logsWritten()).toEqual([
          {
            ncrId,
            action: NcrLogAction.UPDATED,
            content: 'Cập nhật NCR',
            performedBy: userId,
          },
        ]);
      },
    );

    it('keeps the stored quantities when the request omits them', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ ngQty: 10, reworkQty: 6, remakeQty: 2 }),
      );

      await update({ rootCause: 'Mòn dao' });

      expect(ncrUpdates()[0]).toMatchObject({
        ngQty: 10,
        reworkQty: 6,
        remakeQty: 2,
      });
    });

    it('lets a manual NCR change its NG quantity', async () => {
      findNcr.mockResolvedValue(ncrRow({ ngQty: 10 }));

      await update({ ngQty: 25, reworkQty: 20 });

      expect(ncrUpdates()[0]).toMatchObject({ ngQty: 25, reworkQty: 20 });
    });

    it.each([NcrOriginType.OQC, NcrOriginType.RECEIPT])(
      'rejects a changed NG quantity on an NCR that came from %s with 422 E349',
      async (originType) => {
        findNcr.mockResolvedValue(ncrRow({ originType, ngQty: 10 }));

        expect(await errorOf(update({ ngQty: 99, reworkQty: 5 }))).toEqual({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errorCode: ErrorCode.E349,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('accepts the unchanged NG quantity resent for an OQC NCR', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ originType: NcrOriginType.OQC, ngQty: 10 }),
      );

      await update({ ngQty: 10, reworkQty: 5 });

      expect(ncrUpdates()[0]).toMatchObject({ ngQty: 10, reworkQty: 5 });
    });

    it('rejects rework plus remake above the NG quantity with 400 E303', async () => {
      findNcr.mockResolvedValue(ncrRow({ ngQty: 10 }));

      expect(await errorOf(update({ reworkQty: 6, remakeQty: 5 }))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E303,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts rework plus remake equal to the NG quantity', async () => {
      findNcr.mockResolvedValue(ncrRow({ ngQty: 10 }));

      await update({ reworkQty: 6, remakeQty: 4 });

      expect(ncrUpdates()).toHaveLength(1);
    });

    it('counts the stored remake quantity against a new rework quantity', async () => {
      findNcr.mockResolvedValue(ncrRow({ ngQty: 10, remakeQty: 8 }));

      expect(await errorOf(update({ reworkQty: 3 }))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E303,
      });
    });

    it('measures the cap on an OQC NCR against its fixed NG quantity, not the requested one', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ originType: NcrOriginType.OQC, ngQty: 4 }),
      );

      expect(await errorOf(update({ reworkQty: 10 }))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E303,
      });
    });
  });

  describe('submitNcr', () => {
    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(service.submitNcr(ncrId, userId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
    });

    it.each(statusesExcept(NcrStatus.OPEN, NcrStatus.REJECTED))(
      'rejects submitting an NCR in %s with 409 E301',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(await errorOf(service.submitNcr(ncrId, userId))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(updates).toHaveLength(0);
      },
    );

    it('checks the status before the analysis fields', async () => {
      findNcr.mockResolvedValue(
        ncrRow({
          status: NcrStatus.APPROVED,
          departmentId: null,
          rootCause: null,
        }),
      );

      expect(await errorOf(service.submitNcr(ncrId, userId))).toMatchObject({
        errorCode: ErrorCode.E301,
      });
    });

    it('rejects an NCR without a department with 400 E302', async () => {
      findNcr.mockResolvedValue(ncrRow({ departmentId: null }));

      expect(await errorOf(service.submitNcr(ncrId, userId))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E302,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['root cause', { rootCause: null }],
      ['corrective action', { correctiveAction: null }],
      ['root cause as an empty string', { rootCause: '' }],
    ])('rejects an NCR without %s with 400 E309', async (_label, overrides) => {
      findNcr.mockResolvedValue(ncrRow(overrides));

      expect(await errorOf(service.submitNcr(ncrId, userId))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E309,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('reports the department before the analysis when both are missing', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ departmentId: null, rootCause: null }),
      );

      expect(await errorOf(service.submitNcr(ncrId, userId))).toMatchObject({
        errorCode: ErrorCode.E302,
      });
    });

    it('rejects rework quantity without repair operations with 400 E310', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ reworkQty: 3, reworkOperationIds: [] }),
      );

      expect(await errorOf(service.submitNcr(ncrId, userId))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E310,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('does not ask for repair operations when only remake quantity is set', async () => {
      findNcr.mockResolvedValue(ncrRow({ remakeQty: 3 }));

      await service.submitNcr(ncrId, userId);

      expect(ncrUpdates()).toHaveLength(1);
    });

    it.each([NcrStatus.OPEN, NcrStatus.REJECTED])(
      'moves an NCR in %s to PENDING_APPROVAL, clears the rejection reason and logs SUBMITTED',
      async (status) => {
        findNcr.mockResolvedValue(
          ncrRow({ status, reworkQty: 3, reworkOperationIds: ['op-1'] }),
        );

        await service.submitNcr(ncrId, userId);

        expect(ncrUpdates()).toEqual([
          {
            status: NcrStatus.PENDING_APPROVAL,
            submittedBy: userId,
            submittedAt: expect.any(Date) as unknown,
            rejectionReason: null,
          },
        ]);
        expect(logsWritten()).toEqual([
          {
            ncrId,
            action: NcrLogAction.SUBMITTED,
            content: 'Gửi Giám đốc duyệt',
            performedBy: userId,
          },
        ]);
      },
    );
  });

  describe('status changed between the check and the write', () => {
    // Các thao tác đọc NCR ngoài transaction; bên thua đua không khớp được dòng nào khi ghi.
    it.each([
      [
        'updateNcr',
        { status: NcrStatus.OPEN },
        () => service.updateNcr(ncrId, { rootCause: 'Mòn dao' }, userId),
      ],
      [
        'submitNcr',
        { status: NcrStatus.OPEN },
        () => service.submitNcr(ncrId, userId),
      ],
      [
        'approveNcr',
        { status: NcrStatus.PENDING_APPROVAL },
        () => service.approveNcr(ncrId, userId),
      ],
      [
        'rejectNcr',
        { status: NcrStatus.PENDING_APPROVAL },
        () => service.rejectNcr(ncrId, { reason: 'Thiếu căn cứ' }, userId),
      ],
      [
        'closeNcr',
        { status: NcrStatus.APPROVED },
        () => service.closeNcr(ncrId, userId),
      ],
      [
        'completeWithoutProductionOrder',
        { status: NcrStatus.APPROVED, remakeQty: 2 },
        () => service.completeWithoutProductionOrder(ncrId, userId),
      ],
    ])(
      '%s answers 409 E301 and logs nothing when no row matches the status',
      async (_, ncr, act) => {
        findNcr.mockResolvedValue(ncrRow(ncr));
        tx.update.mockReturnValue({
          set: vi.fn(() => chainable([]) as unknown),
        });

        expect(await errorOf(act())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(inserts).toHaveLength(0);
      },
    );
  });

  describe('approveNcr', () => {
    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(service.approveNcr(ncrId, userId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
    });

    it.each(statusesExcept(NcrStatus.PENDING_APPROVAL))(
      'rejects approving an NCR in %s with 409 E301',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(await errorOf(service.approveNcr(ncrId, userId))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(updates).toHaveLength(0);
        expect(inserts).toHaveLength(0);
      },
    );

    it('approves a pending NCR with the approver and time, and logs APPROVED', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.PENDING_APPROVAL }));

      await service.approveNcr(ncrId, userId);

      expect(ncrUpdates()).toEqual([
        {
          status: NcrStatus.APPROVED,
          approvedBy: userId,
          approvedAt: expect.any(Date) as unknown,
        },
      ]);
      expect(logsWritten()).toEqual([
        {
          ncrId,
          action: NcrLogAction.APPROVED,
          content: 'Duyệt NCR',
          performedBy: userId,
        },
      ]);
    });
  });

  describe('rejectNcr', () => {
    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(
        await errorOf(service.rejectNcr(ncrId, { reason: 'Thiếu' }, userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E300 });
    });

    it.each(statusesExcept(NcrStatus.PENDING_APPROVAL))(
      'rejects declining an NCR in %s with 409 E301',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(
          await errorOf(service.rejectNcr(ncrId, { reason: 'Thiếu' }, userId)),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E301 });
        expect(updates).toHaveLength(0);
      },
    );

    it('sends a pending NCR back to REJECTED with the reason, and logs it', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.PENDING_APPROVAL }));

      await service.rejectNcr(ncrId, { reason: 'Thiếu nguyên nhân' }, userId);

      expect(ncrUpdates()).toEqual([
        { status: NcrStatus.REJECTED, rejectionReason: 'Thiếu nguyên nhân' },
      ]);
      expect(logsWritten()).toEqual([
        {
          ncrId,
          action: NcrLogAction.REJECTED,
          content: 'Không duyệt: Thiếu nguyên nhân',
          performedBy: userId,
        },
      ]);
    });
  });

  describe('closeNcr', () => {
    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(service.closeNcr(ncrId, userId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
    });

    it.each(statusesExcept(NcrStatus.APPROVED))(
      'rejects closing an NCR in %s with 409 E301',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(await errorOf(service.closeNcr(ncrId, userId))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(updates).toHaveLength(0);
      },
    );

    it.each([
      ['rework', { reworkQty: 3 }],
      ['remake', { remakeQty: 2 }],
    ])(
      'rejects closing an approved NCR that still has %s quantity with 409 E301',
      async (_label, overrides) => {
        findNcr.mockResolvedValue(
          ncrRow({ status: NcrStatus.APPROVED, ...overrides }),
        );

        expect(await errorOf(service.closeNcr(ncrId, userId))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('closes an approved record-only NCR, stamps closedAt and logs CLOSED', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.APPROVED }));

      await service.closeNcr(ncrId, userId);

      expect(ncrUpdates()).toEqual([
        { status: NcrStatus.CLOSED, closedAt: expect.any(Date) as unknown },
      ]);
      expect(logsWritten()).toEqual([
        {
          ncrId,
          action: NcrLogAction.CLOSED,
          content: 'Đóng NCR',
          performedBy: userId,
        },
      ]);
    });
  });

  describe('completeWithoutProductionOrder', () => {
    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(
        await errorOf(service.completeWithoutProductionOrder(ncrId, userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E300 });
    });

    it.each(statusesExcept(NcrStatus.APPROVED))(
      'rejects skipping the production order of an NCR in %s with 409 E301',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status, reworkQty: 3 }));

        expect(
          await errorOf(service.completeWithoutProductionOrder(ncrId, userId)),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E301 });
        expect(updates).toHaveLength(0);
      },
    );

    it('rejects an approved NCR with nothing to process with 400 E307', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.APPROVED }));

      expect(
        await errorOf(service.completeWithoutProductionOrder(ncrId, userId)),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E307 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('checks the status before the processing quantity', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.OPEN }));

      expect(
        await errorOf(service.completeWithoutProductionOrder(ncrId, userId)),
      ).toMatchObject({ errorCode: ErrorCode.E301 });
    });

    it('moves an approved NCR to PENDING_QC without creating a production order', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ status: NcrStatus.APPROVED, remakeQty: 4 }),
      );

      await service.completeWithoutProductionOrder(ncrId, userId);

      expect(ncrUpdates()).toEqual([{ status: NcrStatus.PENDING_QC }]);
      expect(logsWritten()).toEqual([
        {
          ncrId,
          action: NcrLogAction.PENDING_QC,
          content: 'Không tạo LSX — chờ OQC lại',
          performedBy: userId,
        },
      ]);
      expect(generateDocumentCode).not.toHaveBeenCalled();
    });
  });

  describe('saveCostLines', () => {
    const line = (overrides: Record<string, unknown> = {}) => ({
      kind: NcrCostKind.MATERIAL,
      description: 'Phôi',
      itemId: 'material-id',
      quantity: 2,
      unitPrice: 1500,
      ...overrides,
    });
    const saveLines = (lines: ReturnType<typeof line>[]) =>
      service.saveCostLines(ncrId, { lines });

    it('rejects an unknown NCR with 404 E300 and touches no cost line', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(saveLines([line()]))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('only clears the cost lines when the new list is empty', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await saveLines([]);

      expect(tx.delete).toHaveBeenCalledWith(ncrCostLines);
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('replaces the old lines before inserting the new ones, numbering them in order', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await saveLines([
        line(),
        line({
          kind: NcrCostKind.LABOR,
          description: 'Công sửa',
          itemId: undefined,
        }),
      ]);

      expect(tx.delete.mock.invocationCallOrder[0]).toBeLessThan(
        tx.insert.mock.invocationCallOrder[0],
      );
      const insertedLines = inserts[0].values as Record<string, unknown>[];
      expect(inserts[0].table).toBe(ncrCostLines);
      expect(insertedLines.map((inserted) => inserted.sortOrder)).toEqual([
        0, 1,
      ]);
      expect(insertedLines[0]).toEqual({
        ncrId,
        kind: NcrCostKind.MATERIAL,
        description: 'Phôi',
        itemId: 'material-id',
        quantity: 2,
        unitPrice: 1500,
        amount: 3000,
        sortOrder: 0,
      });
    });

    it('computes amount as quantity times unit price rounded to 2 decimals', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await saveLines([
        line({ quantity: 3, unitPrice: 0.333 }),
        line({ quantity: 0.5, unitPrice: 1234.567 }),
        line({ quantity: 0, unitPrice: 999 }),
      ]);

      const insertedLines = inserts[0].values as { amount: number }[];
      expect(insertedLines.map((inserted) => inserted.amount)).toEqual([
        1, 617.28, 0,
      ]);
    });

    it('writes no NCR log for a cost estimate change', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await saveLines([line()]);

      expect(logsWritten()).toHaveLength(0);
    });
  });
});
