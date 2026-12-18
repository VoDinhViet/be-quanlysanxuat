import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ProductionJobLogAction,
  productionJobLogs,
  productionJobs,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getAvailableQuantities } from '../inventory/available-quantity.query.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { UsersService } from '../users/users.service.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { createJobSnapshot } from './production-job-snapshot.query.js';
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

const jobId = 'job-id';
const userId = 'starter-user-id';
const productionOrderId = 'production-order-id';

const storedJob = (overrides: Record<string, unknown> = {}) => ({
  id: jobId,
  status: ProductionJobStatus.PENDING,
  quantity: 10,
  itemId: 'finished-good-id',
  productionOrderId,
  snapshotLoadedAt: new Date('2026-12-01T01:00:00Z'),
  ...overrides,
});

describe('ProductionJobsService startJob', () => {
  let service: ProductionJobsService;
  let lockModes: unknown[];
  let tx: {
    execute: Mock;
    select: Mock;
    update: Mock;
    insert: Mock;
  };
  let setValues: Mock;
  let insertValues: Mock;
  let purchaseRequestsService: { createShortageRequest: Mock };
  let usersService: { getUserDepartmentId: Mock };

  // `.where()` đọc thẳng được; `.for('update')` ghi lại chế độ khoá hàng Job.
  const jobSelect = (selected: unknown[]) => ({
    from: () => ({
      where: () =>
        Object.assign(Promise.resolve(selected), {
          for: (mode: unknown) => {
            lockModes.push(mode);
            return Promise.resolve(selected);
          },
        }),
    }),
  });
  const issueSelect = (selected: unknown[]) => ({
    from: () => ({ where: () => Promise.resolve(selected) }),
  });
  const partnerSupplySelect = (selected: unknown[]) => ({
    from: () => ({
      where: () => ({ groupBy: () => Promise.resolve(selected) }),
    }),
  });
  const missingOperationSelect = (selected: unknown[]) => ({
    from: () => ({
      where: () => ({ orderBy: () => Promise.resolve(selected) }),
    }),
  });
  // Bốn lần `tx.select` theo thứ tự service gọi: khoá Job, sản phẩm thiếu công đoạn, nhu cầu vật
  // tư, rồi phần khách cấp.
  const queueSelects = (
    job: Record<string, unknown> | undefined,
    jobIssues: { itemId: string | null; requiredQty: number }[] = [],
    partnerSupplies: { itemId: string; quantity: number }[] = [],
    productsWithoutOperations: { label: string }[] = [],
  ) => {
    tx.select.mockReturnValueOnce(jobSelect(job ? [job] : []));
    tx.select.mockReturnValueOnce(
      missingOperationSelect(productsWithoutOperations),
    );
    tx.select.mockReturnValueOnce(issueSelect(jobIssues));
    tx.select.mockReturnValueOnce(partnerSupplySelect(partnerSupplies));
  };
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
  const nothingWritten = () => {
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(
      purchaseRequestsService.createShortageRequest,
    ).not.toHaveBeenCalled();
    expect(createJobSnapshot).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    lockModes = [];
    setValues = vi.fn(() => ({ where: vi.fn() }));
    insertValues = vi.fn();
    tx = {
      execute: vi.fn(),
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
    };
    purchaseRequestsService = { createShortageRequest: vi.fn() };
    usersService = {
      getUserDepartmentId: vi.fn().mockResolvedValue('department-id'),
    };
    (getAvailableQuantities as Mock).mockResolvedValue(new Map());
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PurchaseRequestsService, useValue: purchaseRequestsService },
        { provide: UsersService, useValue: usersService },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobsService);
  });

  describe('rejected starts', () => {
    it('rejects an unknown job with E082 404 before anything is written', async () => {
      queueSelects(undefined);

      await expect(errorOf(service.startJob(jobId, userId))).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      nothingWritten();
    });

    it.each([
      ProductionJobStatus.IN_PROGRESS,
      ProductionJobStatus.WAITING_QC,
      ProductionJobStatus.WAITING_DELIVERY,
      ProductionJobStatus.COMPLETED,
    ])('rejects a %s job with E087 409 and writes nothing', async (status) => {
      queueSelects(storedJob({ status, snapshotLoadedAt: null }));

      await expect(errorOf(service.startJob(jobId, userId))).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E087,
      });
      nothingWritten();
      expect(getAvailableQuantities).not.toHaveBeenCalled();
    });
  });

  it('answers 409 E375 naming the products without operations and writes nothing', async () => {
    queueSelects(storedJob(), [], [], [{ label: 'SP-01 R01' }]);

    await expect(service.startJob(jobId, userId)).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      response: {
        errorCode: ErrorCode.E375,
        details: [{ property: 'products', message: 'SP-01 R01' }],
      },
    });
    nothingWritten();
  });

  describe('locking', () => {
    it('takes the system-wide advisory lock before the job row lock', async () => {
      queueSelects(storedJob());

      await service.startJob(jobId, userId);

      expect(tx.execute).toHaveBeenCalledTimes(1);
      expect(tx.execute.mock.invocationCallOrder[0]).toBeLessThan(
        tx.select.mock.invocationCallOrder[0],
      );
      expect(lockModes).toEqual(['update']);
    });
  });

  describe('snapshot', () => {
    it('reuses the snapshot already on the job', async () => {
      queueSelects(storedJob());

      await service.startJob(jobId, userId);

      expect(createJobSnapshot).not.toHaveBeenCalled();
    });

    it('builds the snapshot first when an old job has none', async () => {
      const oldJob = storedJob({ snapshotLoadedAt: null });
      queueSelects(oldJob);

      await service.startJob(jobId, userId);

      expect(createJobSnapshot).toHaveBeenCalledWith(tx, oldJob);
      expect(
        (createJobSnapshot as Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(tx.update.mock.invocationCallOrder[0]);
    });
  });

  describe('start without shortage', () => {
    it('moves the job to IN_PROGRESS with the starter and the start time', async () => {
      queueSelects(storedJob());

      await service.startJob(jobId, userId);

      expect(tx.update).toHaveBeenCalledWith(productionJobs);
      const updated = (setValues.mock.calls[0] as unknown[])[0] as {
        status: ProductionJobStatus;
        startedBy: string;
        startedAt: Date;
      };
      expect(updated.status).toBe(ProductionJobStatus.IN_PROGRESS);
      expect(updated.startedBy).toBe(userId);
      expect(updated.startedAt).toBeInstanceOf(Date);
    });

    it('logs a plain STARTED entry and creates no purchase request', async () => {
      queueSelects(storedJob(), [{ itemId: 'material-1', requiredQty: 5 }]);
      (getAvailableQuantities as Mock).mockResolvedValue(
        new Map([['material-1', 5]]),
      );

      await service.startJob(jobId, userId);

      expect(tx.insert).toHaveBeenCalledWith(productionJobLogs);
      expect(insertValues).toHaveBeenCalledWith({
        productionJobId: jobId,
        action: ProductionJobLogAction.STARTED,
        content: 'Xác nhận kế hoạch',
        performedBy: userId,
      });
      expect(
        purchaseRequestsService.createShortageRequest,
      ).not.toHaveBeenCalled();
      expect(usersService.getUserDepartmentId).not.toHaveBeenCalled();
    });

    it('skips the stock lookup when the job has no material lines', async () => {
      queueSelects(storedJob(), []);

      await service.startJob(jobId, userId);

      expect(getAvailableQuantities).not.toHaveBeenCalled();
    });

    it('ignores lines whose material was deleted after the snapshot', async () => {
      queueSelects(storedJob(), [
        { itemId: null, requiredQty: 9 },
        { itemId: null, requiredQty: 3 },
      ]);

      await service.startJob(jobId, userId);

      expect(getAvailableQuantities).not.toHaveBeenCalled();
      expect(
        purchaseRequestsService.createShortageRequest,
      ).not.toHaveBeenCalled();
    });
  });

  describe('shortage request', () => {
    it('reads the available stock of the lines, excluding the job own demand', async () => {
      queueSelects(storedJob(), [
        { itemId: 'material-1', requiredQty: 5 },
        { itemId: null, requiredQty: 2 },
        { itemId: 'material-2', requiredQty: 1 },
      ]);

      await service.startJob(jobId, userId);

      expect(getAvailableQuantities).toHaveBeenCalledWith(tx, {
        itemIds: ['material-1', 'material-2'],
        excludeJobId: jobId,
      });
    });

    it('requests only the missing part and records the part covered by stock', async () => {
      queueSelects(storedJob(), [{ itemId: 'material-1', requiredQty: 10 }]);
      (getAvailableQuantities as Mock).mockResolvedValue(
        new Map([['material-1', 4]]),
      );

      await service.startJob(jobId, userId);

      expect(usersService.getUserDepartmentId).toHaveBeenCalledWith(tx, userId);
      expect(
        purchaseRequestsService.createShortageRequest,
      ).toHaveBeenCalledWith(tx, {
        departmentId: 'department-id',
        productionOrderId,
        productionJobId: jobId,
        createdBy: userId,
        items: [{ itemId: 'material-1', quantity: 6, fromStockQty: 4 }],
      });
    });

    it('treats a negative available quantity as zero and buys the whole demand', async () => {
      queueSelects(storedJob(), [{ itemId: 'material-1', requiredQty: 8 }]);
      (getAvailableQuantities as Mock).mockResolvedValue(
        new Map([['material-1', -3]]),
      );

      await service.startJob(jobId, userId);

      const request = (
        purchaseRequestsService.createShortageRequest.mock.calls[0] as unknown[]
      )[1] as { items: unknown[] };
      expect(request.items).toEqual([
        { itemId: 'material-1', quantity: 8, fromStockQty: 0 },
      ]);
    });

    it('treats a material missing from the stock map as having no stock', async () => {
      queueSelects(storedJob(), [{ itemId: 'material-1', requiredQty: 2.5 }]);

      await service.startJob(jobId, userId);

      const request = (
        purchaseRequestsService.createShortageRequest.mock.calls[0] as unknown[]
      )[1] as { items: unknown[] };
      expect(request.items).toEqual([
        { itemId: 'material-1', quantity: 2.5, fromStockQty: 0 },
      ]);
    });

    it('leaves out the materials stock already covers', async () => {
      queueSelects(storedJob(), [
        { itemId: 'covered', requiredQty: 5 },
        { itemId: 'exact', requiredQty: 7 },
        { itemId: 'short', requiredQty: 6 },
      ]);
      (getAvailableQuantities as Mock).mockResolvedValue(
        new Map([
          ['covered', 50],
          ['exact', 7],
          ['short', 1],
        ]),
      );

      await service.startJob(jobId, userId);

      const request = (
        purchaseRequestsService.createShortageRequest.mock.calls[0] as unknown[]
      )[1] as { items: unknown[] };
      expect(request.items).toEqual([
        { itemId: 'short', quantity: 5, fromStockQty: 1 },
      ]);
    });

    it('buys only the company share of a material the customer partly supplies', async () => {
      queueSelects(
        storedJob(),
        [
          { itemId: 'customer-only', requiredQty: 4 },
          { itemId: 'mixed', requiredQty: 10 },
        ],
        [
          { itemId: 'customer-only', quantity: 4 },
          { itemId: 'mixed', quantity: 6 },
        ],
      );
      (getAvailableQuantities as Mock).mockResolvedValue(
        new Map([['mixed', 1]]),
      );

      await service.startJob(jobId, userId);

      const request = (
        purchaseRequestsService.createShortageRequest.mock.calls[0] as unknown[]
      )[1] as { items: unknown[] };
      expect(request.items).toEqual([
        { itemId: 'mixed', quantity: 3, fromStockQty: 1 },
      ]);
    });

    it('counts the short materials in the log and writes the log before the request', async () => {
      queueSelects(storedJob(), [
        { itemId: 'material-1', requiredQty: 5 },
        { itemId: 'material-2', requiredQty: 5 },
      ]);

      await service.startJob(jobId, userId);

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          action: ProductionJobLogAction.STARTED,
          content: 'Xác nhận kế hoạch — sinh đề xuất mua 2 vật tư thiếu',
        }),
      );
      expect(insertValues.mock.invocationCallOrder[0]).toBeLessThan(
        purchaseRequestsService.createShortageRequest.mock
          .invocationCallOrder[0],
      );
    });

    it('propagates a failing purchase request so the transaction rolls back', async () => {
      queueSelects(storedJob(), [{ itemId: 'material-1', requiredQty: 5 }]);
      purchaseRequestsService.createShortageRequest.mockRejectedValue(
        new AppException(ErrorCode.E087, HttpStatus.CONFLICT),
      );

      await expect(service.startJob(jobId, userId)).rejects.toBeInstanceOf(
        AppException,
      );
    });
  });
});
