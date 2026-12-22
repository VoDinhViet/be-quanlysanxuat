import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  productionJobs,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { UsersService } from '../users/users.service.js';
import {
  addJobIssues,
  removeJobIssue,
  updateJobIssue,
} from './production-job-issues.query.js';
import {
  clearJobSnapshot,
  createJobSnapshot,
} from './production-job-snapshot.query.js';
import { ProductionJobsService } from './production-jobs.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../purchase-requests/purchase-requests.service.js', () => ({
  PurchaseRequestsService: class {},
}));
vi.mock('../users/users.service.js', () => ({ UsersService: class {} }));
vi.mock('../oqc/oqc.query.js', () => ({ getOqcRequestableQuantity: vi.fn() }));
vi.mock('../inventory/available-quantity.query.js', () => ({
  availableQuantityByItemSubquery: vi.fn(),
  getAvailableQuantities: vi.fn(),
}));
vi.mock('./production-job-snapshot.query.js', () => ({
  createJobSnapshot: vi.fn(),
  clearJobSnapshot: vi.fn(),
}));
vi.mock('./production-job-issues.query.js', () => ({
  addJobIssues: vi.fn(),
  updateJobIssue: vi.fn(),
  removeJobIssue: vi.fn(),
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
  let tx: { select: Mock; update: Mock };
  let setValues: Mock;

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
    vi.clearAllMocks();
    lockModes = [];
    setValues = vi.fn(() => ({ where: vi.fn() }));
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
    };
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsService,
        { provide: getDrizzleToken(), useValue: mockDb },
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
      tx.select.mockReturnValueOnce({
        from: () => ({
          where: () => Promise.resolve([{ ncrAction: null }]),
        }),
      });

      await service.reloadSnapshot(jobId);

      expect(lockModes).toEqual(['update']);
      expect(clearJobSnapshot).toHaveBeenCalledWith(tx, jobId);
      expect(createJobSnapshot).toHaveBeenCalledWith(tx, job);
      expect(tx.update).toHaveBeenCalledWith(productionJobs);
      expect(
        Object.keys((setValues.mock.calls[0] as unknown[])[0] as object),
      ).toEqual(['itemRevision']);
      expect(
        (clearJobSnapshot as Mock).mock.invocationCallOrder[0],
      ).toBeLessThan((createJobSnapshot as Mock).mock.invocationCallOrder[0]);
      expect(
        (createJobSnapshot as Mock).mock.invocationCallOrder[0],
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
      (addJobIssues as Mock).mockRejectedValueOnce(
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
