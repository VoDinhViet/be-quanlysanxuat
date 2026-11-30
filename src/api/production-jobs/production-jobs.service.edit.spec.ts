import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { productionJobs, ProductionJobStatus } from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { PdfRendererService } from '../../templates/pdf-renderer.service';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service';
import { UsersService } from '../users/users.service';
import {
  addJobIssues,
  removeJobIssue,
  updateJobIssue,
} from './production-job-issues.query';
import {
  clearJobSnapshot,
  createJobSnapshot,
} from './production-job-snapshot.query';
import { ProductionJobsService } from './production-jobs.service';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('../../templates/pdf-renderer.service', () => ({
  PdfRendererService: class {},
}));
jest.mock('../purchase-requests/purchase-requests.service', () => ({
  PurchaseRequestsService: class {},
}));
jest.mock('../users/users.service', () => ({ UsersService: class {} }));
jest.mock('../oqc/oqc.query', () => ({ getOqcRequestableQuantity: jest.fn() }));
jest.mock('../inventory/available-quantity.query', () => ({
  availableQuantityByItemSubquery: jest.fn(),
  getAvailableQuantities: jest.fn(),
}));
jest.mock('./production-job-snapshot.query', () => ({
  createJobSnapshot: jest.fn(),
  clearJobSnapshot: jest.fn(),
}));
jest.mock('./production-job-issues.query', () => ({
  addJobIssues: jest.fn(),
  updateJobIssue: jest.fn(),
  removeJobIssue: jest.fn(),
}));

const jobId = 'job-id';
const issueId = 'issue-id';
const userId = 'editor-user-id';

const storedJob = (status: ProductionJobStatus) => ({
  id: jobId,
  status,
  quantity: 10,
  itemId: 'finished-good-id',
  productionOrderId: 'production-order-id',
  snapshotLoadedAt: new Date('2026-12-01T01:00:00Z'),
});

const notPendingStatuses = [
  ProductionJobStatus.IN_PROGRESS,
  ProductionJobStatus.WAITING_QC,
  ProductionJobStatus.WAITING_DELIVERY,
  ProductionJobStatus.COMPLETED,
];

describe('ProductionJobsService snapshot and material edits', () => {
  let service: ProductionJobsService;
  let lockModes: unknown[];
  let tx: { select: jest.Mock; update: jest.Mock };
  let setValues: jest.Mock;

  // `.where()` đọc thẳng được; `.for('update')` ghi lại chế độ khoá hàng Job.
  const lockJob = (job: Record<string, unknown> | undefined) =>
    tx.select.mockReturnValueOnce({
      from: () => ({
        where: () => ({
          for: (mode: unknown) => {
            lockModes.push(mode);
            return Promise.resolve(job ? [job] : []);
          },
        }),
      }),
    });
  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as AppException;
      return {
        status: exception.getStatus(),
        errorCode: (exception.getResponse() as { errorCode?: string })
          .errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    lockModes = [];
    setValues = jest.fn(() => ({ where: jest.fn() }));
    tx = {
      select: jest.fn(),
      update: jest.fn(() => ({ set: setValues })),
    };
    const mockDb = {
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: PurchaseRequestsService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobsService);
  });

  describe('reloadSnapshot', () => {
    it('clears and rebuilds the snapshot, then restamps the revision, on a PENDING job', async () => {
      const job = storedJob(ProductionJobStatus.PENDING);
      lockJob(job);

      await service.reloadSnapshot(jobId);

      expect(lockModes).toEqual(['update']);
      expect(clearJobSnapshot).toHaveBeenCalledWith(tx, jobId);
      expect(createJobSnapshot).toHaveBeenCalledWith(tx, job);
      expect(tx.update).toHaveBeenCalledWith(productionJobs);
      expect(
        Object.keys((setValues.mock.calls[0] as unknown[])[0] as object),
      ).toEqual(['itemRevision']);
      expect(
        (clearJobSnapshot as jest.Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(
        (createJobSnapshot as jest.Mock).mock.invocationCallOrder[0],
      );
      expect(
        (createJobSnapshot as jest.Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(tx.update.mock.invocationCallOrder[0]);
    });

    it('rejects an unknown job with E082 404 and touches no snapshot', async () => {
      lockJob(undefined);

      await expect(errorOf(service.reloadSnapshot(jobId))).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(clearJobSnapshot).not.toHaveBeenCalled();
      expect(createJobSnapshot).not.toHaveBeenCalled();
    });

    it.each(notPendingStatuses)(
      'rejects a %s job with E087 409 and keeps its snapshot',
      async (status) => {
        lockJob(storedJob(status));

        await expect(errorOf(service.reloadSnapshot(jobId))).resolves.toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E087,
        });
        expect(clearJobSnapshot).not.toHaveBeenCalled();
        expect(createJobSnapshot).not.toHaveBeenCalled();
        expect(tx.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('material lines', () => {
    const calls = [
      [
        'addIssues',
        () =>
          service.addIssues(
            jobId,
            { items: [{ itemId: 'material-1', requiredQty: 3 }] },
            userId,
          ),
        addJobIssues,
        {
          jobId,
          lines: [{ itemId: 'material-1', requiredQty: 3 }],
          userId,
        },
      ],
      [
        'updateIssue',
        () => service.updateIssue(jobId, issueId, { requiredQty: 7 }, userId),
        updateJobIssue,
        { jobId, issueId, requiredQty: 7, userId },
      ],
      [
        'removeIssue',
        () => service.removeIssue(jobId, issueId, userId),
        removeJobIssue,
        { jobId, issueId, userId },
      ],
    ] as const;

    it.each(calls)(
      '%s runs on a locked PENDING job in the same transaction',
      async (_name, run, query, expectedParams) => {
        lockJob(storedJob(ProductionJobStatus.PENDING));

        await run();

        expect(lockModes).toEqual(['update']);
        expect(query).toHaveBeenCalledWith(tx, expectedParams);
      },
    );

    it.each(calls)(
      '%s rejects an unknown job with E082 404 before the query runs',
      async (_name, run, query) => {
        lockJob(undefined);

        await expect(errorOf(run())).resolves.toEqual({
          status: HttpStatus.NOT_FOUND,
          errorCode: ErrorCode.E082,
        });
        expect(query).not.toHaveBeenCalled();
      },
    );

    describe.each(calls)('%s on a started job', (_name, run, query) => {
      it.each(notPendingStatuses)(
        'rejects a %s job with E087 409 before the query runs',
        async (status) => {
          lockJob(storedJob(status));

          await expect(errorOf(run())).resolves.toEqual({
            status: HttpStatus.CONFLICT,
            errorCode: ErrorCode.E087,
          });
          expect(query).not.toHaveBeenCalled();
        },
      );
    });

    it('lets the error of the query pass through', async () => {
      lockJob(storedJob(ProductionJobStatus.PENDING));
      (addJobIssues as jest.Mock).mockRejectedValueOnce(
        new AppException(ErrorCode.E281, HttpStatus.CONFLICT),
      );

      await expect(
        errorOf(service.addIssues(jobId, { items: [] }, userId)),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E281,
      });
    });
  });
});
