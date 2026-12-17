import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  OperationType,
  productionJobOperations,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { UsersService } from '../users/users.service.js';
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

const bomItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'bom-item-1',
  itemId: 'item-1',
  code: 'CT1',
  revision: 'R01',
  name: 'Sản phẩm con 1',
  itemType: 'PRODUCT',
  level: 1,
  plannedQuantity: 20,
  sortOrder: 1,
  imageFile: null,
  ...overrides,
});

const jobOperation = (overrides: Record<string, unknown> = {}) => ({
  id: 'job-operation-1',
  productionJobBomItemId: 'bom-item-1',
  operationId: 'operation-cut',
  code: 'CUT',
  name: 'Cắt',
  type: OperationType.INHOUSE,
  sortOrder: 1,
  note: null,
  successorId: null,
  completedQuantity: 0,
  rejectedQuantity: 0,
  completedDate: null,
  manualClosedAt: null,
  manualClosedBy: null,
  manualCloseReason: null,
  lastReportedAt: null,
  dueDate: null,
  createdAt: new Date('2026-12-01T01:00:00Z'),
  ...overrides,
});

describe('ProductionJobsService operations', () => {
  let service: ProductionJobsService;
  let mockDb: {
    select: Mock;
    update: Mock;
    transaction: Mock;
    query: {
      productionJobs: { findFirst: Mock };
      productionJobOperations: { findMany: Mock };
      productionOrders: { findFirst: Mock };
    };
  };
  let setValues: Mock;
  let returning: Mock;
  let txUpdate: Mock;
  let txSetValues: Mock;

  const jobWithStatus = (status: ProductionJobStatus) =>
    mockDb.query.productionJobs.findFirst.mockResolvedValue({
      id: jobId,
      status,
      quantity: 10,
      itemId: 'finished-good-id',
      productionOrderId: 'production-order-id',
    });
  // Hai `select` song song theo thứ tự service gọi: BOM item rồi công đoạn.
  const queueTreeSelects = (bomItems: unknown[], jobOperations: unknown[]) => {
    mockDb.select
      .mockReturnValueOnce(chainable(bomItems))
      .mockReturnValueOnce(chainable(jobOperations));
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    returning = vi.fn().mockResolvedValue([{ id: 'job-operation-1' }]);
    setValues = vi.fn(() => ({ where: () => ({ returning }) }));
    txSetValues = vi.fn(() => ({ where: vi.fn() }));
    txUpdate = vi.fn(() => ({ set: txSetValues }));
    mockDb = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback({ update: txUpdate, query: mockDb.query }),
      ),
      query: {
        productionJobs: { findFirst: vi.fn() },
        productionJobOperations: { findMany: vi.fn() },
        productionOrders: { findFirst: vi.fn() },
      },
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

  describe('getProductionJobOperations', () => {
    it('rejects an unknown job with E082 404 before reading the tree', async () => {
      mockDb.query.productionJobs.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(service.getProductionJobOperations(jobId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('groups the operations under their BOM item with its planned quantity', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [
          bomItem(),
          bomItem({ id: 'bom-item-2', code: 'CT2', plannedQuantity: 5 }),
        ],
        [
          jobOperation(),
          jobOperation({
            id: 'job-operation-2',
            productionJobBomItemId: 'bom-item-2',
          }),
        ],
      );

      const groups = await service.getProductionJobOperations(jobId);

      expect(groups.map((group) => group.code)).toEqual(['CT1', 'CT2']);
      expect(groups[0].operations).toEqual([
        expect.objectContaining({ id: 'job-operation-1', plannedQuantity: 20 }),
      ]);
      expect(groups[1].operations).toEqual([
        expect.objectContaining({ id: 'job-operation-2', plannedQuantity: 5 }),
      ]);
    });

    it('leaves out a BOM item without any operation', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [bomItem(), bomItem({ id: 'bom-item-2', code: 'CT2' })],
        [jobOperation()],
      );

      const groups = await service.getProductionJobOperations(jobId);

      expect(groups.map((group) => group.code)).toEqual(['CT1']);
    });

    it('keeps only the BOM items holding the filtered operation', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [bomItem(), bomItem({ id: 'bom-item-2', code: 'CT2' })],
        [
          jobOperation({ id: 'cut-1', operationId: 'operation-cut' }),
          jobOperation({
            id: 'paint-1',
            operationId: 'operation-paint',
            productionJobBomItemId: 'bom-item-1',
          }),
          jobOperation({
            id: 'paint-2',
            operationId: 'operation-paint',
            productionJobBomItemId: 'bom-item-2',
          }),
        ],
      );

      const groups = await service.getProductionJobOperations(
        jobId,
        'operation-paint',
      );

      expect(
        groups.map((group) => group.operations.map((op) => op.id)),
      ).toEqual([['paint-1'], ['paint-2']]);
    });

    it('names the next operation even when it is filtered out, and null at the end', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [bomItem()],
        [
          jobOperation({
            id: 'cut-1',
            operationId: 'operation-cut',
            successorId: 'paint-1',
          }),
          jobOperation({
            id: 'paint-1',
            operationId: 'operation-paint',
            name: 'Sơn',
            successorId: null,
          }),
        ],
      );

      const [cutGroup] = await service.getProductionJobOperations(
        jobId,
        'operation-cut',
      );
      queueTreeSelects(
        [bomItem()],
        [jobOperation({ id: 'paint-1', name: 'Sơn', successorId: null })],
      );
      const [paintGroup] = await service.getProductionJobOperations(jobId);

      expect(cutGroup.operations[0].nextOperationName).toBe('Sơn');
      expect(paintGroup.operations[0].nextOperationName).toBeNull();
    });

    describe('isReady', () => {
      const chain = (
        firstDone: boolean,
        secondDone: boolean,
        overrides: Record<string, unknown> = {},
      ) => [
        jobOperation({
          id: 'first',
          successorId: 'second',
          completedDate: firstDone ? new Date('2026-12-02T00:00:00Z') : null,
        }),
        jobOperation({
          id: 'second',
          completedDate: secondDone ? new Date('2026-12-03T00:00:00Z') : null,
          ...overrides,
        }),
      ];
      const readyOf = async (
        status: ProductionJobStatus,
        jobOperations: unknown[],
      ) => {
        jobWithStatus(status);
        queueTreeSelects([bomItem()], jobOperations);
        const [group] = await service.getProductionJobOperations(jobId);
        const readinessById: Record<string, boolean> = {};
        for (const operation of group.operations) {
          readinessById[operation.id as string] = operation.isReady;
        }
        return readinessById;
      };

      it('is true for an unfinished operation whose predecessors are all done', async () => {
        await expect(
          readyOf(ProductionJobStatus.IN_PROGRESS, chain(true, false)),
        ).resolves.toEqual({ first: false, second: true });
      });

      it('is true for a first operation and false for its unfinished successor', async () => {
        await expect(
          readyOf(ProductionJobStatus.IN_PROGRESS, chain(false, false)),
        ).resolves.toEqual({ first: true, second: false });
      });

      it('keeps a join waiting for every one of several predecessors', async () => {
        const jobOperations = [
          jobOperation({
            id: 'left',
            successorId: 'join',
            completedDate: new Date('2026-12-02T00:00:00Z'),
          }),
          jobOperation({ id: 'right', successorId: 'join' }),
          jobOperation({ id: 'join' }),
        ];

        await expect(
          readyOf(ProductionJobStatus.IN_PROGRESS, jobOperations),
        ).resolves.toEqual({ left: false, right: true, join: false });
      });

      it('is false once the operation itself is done', async () => {
        await expect(
          readyOf(ProductionJobStatus.IN_PROGRESS, chain(true, true)),
        ).resolves.toEqual({ first: false, second: false });
      });

      it('is false for an operation without a link to the master operation', async () => {
        await expect(
          readyOf(
            ProductionJobStatus.IN_PROGRESS,
            chain(true, false, { operationId: null }),
          ),
        ).resolves.toEqual({ first: false, second: false });
      });

      it.each([
        ProductionJobStatus.PENDING,
        ProductionJobStatus.WAITING_QC,
        ProductionJobStatus.WAITING_DELIVERY,
        ProductionJobStatus.COMPLETED,
      ])('is false everywhere on a %s job', async (status) => {
        await expect(readyOf(status, chain(true, false))).resolves.toEqual({
          first: false,
          second: false,
        });
      });
    });
  });

  describe('getProductionJobPlanOperations', () => {
    it('rejects an unknown job with E082 404', async () => {
      mockDb.query.productionJobs.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(service.getProductionJobPlanOperations(jobId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('merges operations of one kind: ids, deepest level, lowest order, latest due date', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [
          { id: 'bom-item-1', code: 'CT1', level: 1 },
          { id: 'bom-item-2', code: 'CT2', level: 2 },
          { id: 'bom-item-3', code: null, level: 3 },
        ],
        [
          jobOperation({
            id: 'cut-1',
            operationId: 'Operation-Cut',
            productionJobBomItemId: 'bom-item-1',
            sortOrder: 2,
            dueDate: new Date('2026-12-10T00:00:00Z'),
          }),
          jobOperation({
            id: 'cut-2',
            operationId: 'operation-cut',
            productionJobBomItemId: 'bom-item-2',
            sortOrder: 1,
            dueDate: new Date('2026-12-12T00:00:00Z'),
          }),
          jobOperation({
            id: 'cut-3',
            operationId: 'operation-cut',
            productionJobBomItemId: 'bom-item-1',
            sortOrder: 5,
            dueDate: null,
          }),
          jobOperation({
            id: 'cut-4',
            operationId: 'operation-cut',
            productionJobBomItemId: 'bom-item-3',
            sortOrder: 4,
            dueDate: new Date('2026-12-01T00:00:00Z'),
          }),
        ],
      );

      const [cutGroup] = await service.getProductionJobPlanOperations(jobId);

      expect(cutGroup).toEqual({
        key: 'operation-cut',
        code: 'CUT',
        name: 'Cắt',
        operationIds: ['cut-1', 'cut-2', 'cut-3', 'cut-4'],
        bomItemCodes: ['CT1', 'CT2'],
        sortOrder: 1,
        level: 3,
        dueDate: new Date('2026-12-12T00:00:00Z'),
      });
    });

    it('keys an operation without a master operation by its trimmed lower-case code', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [{ id: 'bom-item-1', code: 'CT1', level: 0 }],
        [
          jobOperation({ id: 'asm-1', operationId: null, code: ' ASM ' }),
          jobOperation({ id: 'asm-2', operationId: null, code: 'asm' }),
        ],
      );

      const groups = await service.getProductionJobPlanOperations(jobId);

      expect(groups).toHaveLength(1);
      expect(groups[0].key).toBe('asm');
      expect(groups[0].operationIds).toEqual(['asm-1', 'asm-2']);
    });

    it('sorts by due date, no due date last; equal dates go deepest level first, then by order', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [
          { id: 'bom-item-0', code: 'FG', level: 0 },
          { id: 'bom-item-2', code: 'CT2', level: 2 },
        ],
        [
          jobOperation({
            id: 'no-due',
            operationId: 'op-no-due',
            productionJobBomItemId: 'bom-item-2',
          }),
          jobOperation({
            id: 'late',
            operationId: 'op-late',
            productionJobBomItemId: 'bom-item-0',
            dueDate: new Date('2026-12-09T00:00:00Z'),
          }),
          jobOperation({
            id: 'tie-shallow',
            operationId: 'op-tie-shallow',
            productionJobBomItemId: 'bom-item-0',
            sortOrder: 1,
            dueDate: new Date('2026-12-05T00:00:00Z'),
          }),
          jobOperation({
            id: 'tie-deep-second',
            operationId: 'op-tie-deep-second',
            productionJobBomItemId: 'bom-item-2',
            sortOrder: 7,
            dueDate: new Date('2026-12-05T00:00:00Z'),
          }),
          jobOperation({
            id: 'tie-deep-first',
            operationId: 'op-tie-deep-first',
            productionJobBomItemId: 'bom-item-2',
            sortOrder: 3,
            dueDate: new Date('2026-12-05T00:00:00Z'),
          }),
        ],
      );

      const groups = await service.getProductionJobPlanOperations(jobId);

      expect(groups.map((group) => group.key)).toEqual([
        'op-tie-deep-first',
        'op-tie-deep-second',
        'op-tie-shallow',
        'op-late',
        'op-no-due',
      ]);
    });

    it('treats an operation whose BOM item is unknown as level 0', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      queueTreeSelects(
        [],
        [jobOperation({ productionJobBomItemId: 'missing-bom-item' })],
      );

      const [group] = await service.getProductionJobPlanOperations(jobId);

      expect(group.level).toBe(0);
      expect(group.bomItemCodes).toEqual([]);
    });
  });

  describe('updateProductionJobOperationDueDate', () => {
    const dueDate = new Date('2099-12-20T00:00:00Z');

    it('rejects an unknown job with E082 404 before updating', async () => {
      mockDb.query.productionJobs.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(
          service.updateProductionJobOperationDueDate(
            jobId,
            'job-operation-1',
            {
              dueDate,
            },
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      ProductionJobStatus.PENDING,
      ProductionJobStatus.WAITING_QC,
      ProductionJobStatus.WAITING_DELIVERY,
      ProductionJobStatus.COMPLETED,
    ])('rejects a %s job with E087 409 before updating', async (status) => {
      jobWithStatus(status);

      await expect(
        errorOf(
          service.updateProductionJobOperationDueDate(
            jobId,
            'job-operation-1',
            {
              dueDate,
            },
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E087,
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a due date in the past with E338 422 before updating', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);

      await expect(
        errorOf(
          service.updateProductionJobOperationDueDate(
            jobId,
            'job-operation-1',
            { dueDate: new Date('2020-01-01T00:00:00Z') },
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E338,
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('writes only the due date of the operation on an IN_PROGRESS job', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);

      await service.updateProductionJobOperationDueDate(
        jobId,
        'job-operation-1',
        { dueDate },
      );

      expect(mockDb.update).toHaveBeenCalledWith(productionJobOperations);
      expect(setValues).toHaveBeenCalledWith({ dueDate });
    });

    it('rejects an operation that is not in this job with E082 404', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      returning.mockResolvedValue([]);

      await expect(
        errorOf(
          service.updateProductionJobOperationDueDate(
            jobId,
            'operation-of-another-job',
            { dueDate },
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E091,
      });
    });
  });

  describe('updateProductionJobOperationsPlan', () => {
    const dueDate = new Date('2099-12-20T00:00:00Z');
    const pastDueDate = new Date('2020-01-01T00:00:00Z');
    // Mọi id công đoạn trong kế hoạch đều thuộc Job và chưa có hạn.
    const allOperationsInJob = () =>
      mockDb.query.productionJobOperations.findMany.mockImplementation(
        ({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(where.id.in.map(() => ({ dueDate: null }))),
      );
    const plan = (...operations: Record<string, unknown>[]) =>
      ({ operations }) as never;

    it('rejects an unknown job with E082 404 before opening a transaction', async () => {
      mockDb.query.productionJobs.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(
          service.updateProductionJobOperationsPlan(
            jobId,
            plan({ id: 'job-operation-1', dueDate }),
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ProductionJobStatus.PENDING,
      ProductionJobStatus.WAITING_QC,
      ProductionJobStatus.WAITING_DELIVERY,
      ProductionJobStatus.COMPLETED,
    ])('rejects a %s job with E087 409 and writes nothing', async (status) => {
      jobWithStatus(status);

      await expect(
        errorOf(
          service.updateProductionJobOperationsPlan(
            jobId,
            plan({ id: 'job-operation-1', dueDate }),
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E087,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('checks the status before it notices an empty plan', async () => {
      jobWithStatus(ProductionJobStatus.PENDING);

      await expect(
        errorOf(service.updateProductionJobOperationsPlan(jobId, plan())),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E087,
      });
    });

    it('does nothing for an empty plan', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);

      await service.updateProductionJobOperationsPlan(jobId, plan());

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('updates the due date of each planned group in one transaction', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      const otherDueDate = new Date('2099-12-25T00:00:00Z');
      allOperationsInJob();

      await service.updateProductionJobOperationsPlan(
        jobId,
        plan(
          { operationIds: ['cut-1', 'cut-2'], dueDate },
          { id: 'paint-1', dueDate: otherDueDate },
        ),
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(txUpdate).toHaveBeenCalledTimes(2);
      expect(txUpdate).toHaveBeenCalledWith(productionJobOperations);
      expect(txSetValues.mock.calls).toEqual([
        [{ dueDate }],
        [{ dueDate: otherDueDate }],
      ]);
    });

    it('prefers operationIds over the single id, and skips an entry with neither', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      allOperationsInJob();

      await service.updateProductionJobOperationsPlan(
        jobId,
        plan(
          { id: 'ignored-id', operationIds: ['cut-1'], dueDate },
          { operationIds: [], dueDate },
          { dueDate },
        ),
      );

      expect(txUpdate).toHaveBeenCalledTimes(1);
    });

    it('falls back to the single id when operationIds is empty', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      allOperationsInJob();

      await service.updateProductionJobOperationsPlan(
        jobId,
        plan({ id: 'job-operation-1', operationIds: [], dueDate }),
      );

      expect(txUpdate).toHaveBeenCalledTimes(1);
    });

    it('rejects an operation id that is not in the job with E091 404 and writes nothing', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      mockDb.query.productionJobOperations.findMany.mockResolvedValue([
        { dueDate: null },
      ]);

      await expect(
        errorOf(
          service.updateProductionJobOperationsPlan(
            jobId,
            plan({ operationIds: ['cut-1', 'other-job-operation'], dueDate }),
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E091,
      });
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it('rejects a new due date in the past with E338 422 and writes nothing', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      allOperationsInJob();

      await expect(
        errorOf(
          service.updateProductionJobOperationsPlan(
            jobId,
            plan({ id: 'cut-1', dueDate: pastDueDate }),
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E338,
      });
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it('keeps a past due date the operation already has, since the form resends the whole schedule', async () => {
      jobWithStatus(ProductionJobStatus.IN_PROGRESS);
      mockDb.query.productionJobOperations.findMany.mockResolvedValue([
        { dueDate: pastDueDate },
      ]);

      await service.updateProductionJobOperationsPlan(
        jobId,
        plan({ id: 'cut-1', dueDate: pastDueDate }),
      );

      expect(txUpdate).toHaveBeenCalledTimes(1);
    });
  });
});
