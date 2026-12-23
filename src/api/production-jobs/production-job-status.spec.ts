import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi } from 'vitest';

import type { DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  InventoryReceiptType,
  NcrOriginType,
  NcrStatus,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobs,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  ProductionOrderNcrAction,
  productionOrders,
  ProductionOrderStatus,
} from '../../database/schemas/index.js';
import { createProductionReceiptForJob } from '../inventory-receipts/production-receipts.write.js';
import { getNcrTransferredQtyByJobId } from '../ncrs/ncrs.query.js';
import { closeNcrIfProductionOrdersDone } from '../ncrs/ncrs.write.js';
import {
  getInspectedQuantityByOperationId,
  getJobLastStep,
  getJobQcCoverage,
  getReceivableOqcQuantitiesByJobId,
} from '../oqc/oqc.query.js';
import {
  nextJobStatus,
  syncJobStatus,
  type JobStatusFacts,
} from './production-job-status.js';
import {
  countOpenJobOperations,
  countOpenOperations,
} from './production-jobs.query.js';

vi.mock('../inventory-receipts/production-receipts.write.js', () => ({
  createProductionReceiptForJob: vi.fn(),
}));
vi.mock('../ncrs/ncrs.query.js', () => ({
  getNcrTransferredQtyByJobId: vi.fn(),
}));
vi.mock('../ncrs/ncrs.write.js', () => ({
  closeNcrIfProductionOrdersDone: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', () => ({
  getInspectedQuantityByOperationId: vi.fn(),
  getJobLastStep: vi.fn(),
  getJobQcCoverage: vi.fn(),
  getReceivableOqcQuantitiesByJobId: vi.fn(),
}));
vi.mock('./production-job-pending-goods.query.js', () => ({
  hasPendingGoods: vi.fn().mockResolvedValue(false),
}));
vi.mock('./production-jobs.query.js', async () => ({
  ...(await vi.importActual<object>('./production-jobs.query.js')),
  countOpenJobOperations: vi.fn(),
  countOpenOperations: vi.fn(),
}));

const { IN_PROGRESS, SUSPENDED, WAITING_QC, WAITING_DELIVERY, COMPLETED } =
  ProductionJobStatus;

const facts = (overrides: Partial<JobStatusFacts> = {}): JobStatusFacts => ({
  status: IN_PROGRESS,
  hasLastStep: true,
  openFinishedGoodStepCount: 1,
  lastStepCompletedQuantity: 0,
  isSubAssemblyRemake: false,
  openOperationCount: 1,
  inspectionCount: 0,
  openInspectionCount: 0,
  uninspectedQuantity: 0,
  hasUndecidedNcr: false,
  hasUncoveredNg: false,
  hasPendingGoods: false,
  receivedQuantity: 0,
  ncrTransferredQuantity: 0,
  requiredReceiptQuantity: 100,
  isLastStepBelowPlan: false,
  ...overrides,
});

const finishedGoodDone = {
  openFinishedGoodStepCount: 0,
  lastStepCompletedQuantity: 100,
};

const qcCovered = {
  inspectionCount: 2,
  openInspectionCount: 0,
  openOperationCount: 0,
  uninspectedQuantity: 0,
};

describe('nextJobStatus', () => {
  it.each<[string, Partial<JobStatusFacts>, ProductionJobStatus | null]>([
    ['stays while work is open', {}, null],
    ['suspends on an undecided NCR', { hasUndecidedNcr: true }, SUSPENDED],
    ['suspends on uncovered NG', { hasUncoveredNg: true }, SUSPENDED],
    ['waits for QC once every FG step is done', finishedGoodDone, WAITING_QC],
    [
      'puts finished FG steps before suspension',
      { ...finishedGoodDone, hasUndecidedNcr: true },
      WAITING_QC,
    ],
    [
      'completes a sub-assembly remake once its FG steps are done',
      { ...finishedGoodDone, isSubAssemblyRemake: true },
      COMPLETED,
    ],
    [
      'completes when the last step closed with nothing passed',
      { openFinishedGoodStepCount: 0, lastStepCompletedQuantity: 0 },
      COMPLETED,
    ],
    [
      'does not treat a job without a last step as finished',
      { hasLastStep: false, openFinishedGoodStepCount: 0 },
      null,
    ],
    ['waits for delivery once QC covers the job', qcCovered, WAITING_DELIVERY],
    [
      'needs at least one inspection',
      { ...qcCovered, inspectionCount: 0 },
      null,
    ],
    [
      'is blocked by an open inspection',
      { ...qcCovered, openInspectionCount: 1 },
      null,
    ],
    [
      'is blocked by an open operation',
      { ...qcCovered, openOperationCount: 1 },
      null,
    ],
    [
      'is blocked by units not yet inspected',
      { ...qcCovered, uninspectedQuantity: 1 },
      null,
    ],
  ])('IN_PROGRESS %s', (_, overrides, expected) => {
    expect(nextJobStatus(facts(overrides))).toBe(expected);
  });

  it.each<[string, Partial<JobStatusFacts>, ProductionJobStatus | null]>([
    ['resumes once nothing holds it', {}, IN_PROGRESS],
    ['stays on an undecided NCR', { hasUndecidedNcr: true }, null],
    ['stays on uncovered NG', { hasUncoveredNg: true }, null],
  ])('SUSPENDED %s', (_, overrides, expected) => {
    expect(nextJobStatus(facts({ status: SUSPENDED, ...overrides }))).toBe(
      expected,
    );
  });

  it.each<[string, Partial<JobStatusFacts>, ProductionJobStatus | null]>([
    ['waits for delivery once QC covers the job', qcCovered, WAITING_DELIVERY],
    ['stays without an inspection', {}, null],
    [
      'stays on an open inspection',
      { ...qcCovered, openInspectionCount: 1 },
      null,
    ],
    [
      'stays on an open operation',
      { ...qcCovered, openOperationCount: 1 },
      null,
    ],
    [
      'stays on units not yet inspected',
      { ...qcCovered, uninspectedQuantity: 1 },
      null,
    ],
    ['is never suspended', { hasUndecidedNcr: true }, null],
  ])('WAITING_QC %s', (_, overrides, expected) => {
    expect(nextJobStatus(facts({ status: WAITING_QC, ...overrides }))).toBe(
      expected,
    );
  });

  it.each<[string, Partial<JobStatusFacts>, ProductionJobStatus | null]>([
    ['stays with nothing received', {}, null],
    ['stays while short', { receivedQuantity: 99 }, null],
    ['completes on full receipt', { receivedQuantity: 100 }, COMPLETED],
    [
      'counts the quantity moved to an NCR',
      { receivedQuantity: 60, ncrTransferredQuantity: 40 },
      COMPLETED,
    ],
    [
      'completes on NCR transfer alone',
      { ncrTransferredQuantity: 100 },
      COMPLETED,
    ],
    [
      'absorbs float noise',
      {
        receivedQuantity: 0.1,
        ncrTransferredQuantity: 0.2,
        requiredReceiptQuantity: 0.3,
      },
      COMPLETED,
    ],
  ])('WAITING_DELIVERY %s', (_, overrides, expected) => {
    expect(
      nextJobStatus(facts({ status: WAITING_DELIVERY, ...overrides })),
    ).toBe(expected);
  });

  it('never leaves COMPLETED', () => {
    expect(
      nextJobStatus(
        facts({
          status: COMPLETED,
          ...finishedGoodDone,
          ...qcCovered,
          hasUndecidedNcr: true,
        }),
      ),
    ).toBeNull();
  });
});

describe('syncJobStatus', () => {
  const jobId = 'job-id';
  const userId = 'user-id';
  const productionOrderId = 'production-order-id';

  type World = {
    status: ProductionJobStatus;
    usesNgThreshold: boolean;
    finishedGoodOpen: number;
    completedQuantity: number;
    manualClosedAt: Date | null;
    finalOperationId: string | null;
    inspections: number;
    received: number;
    transferred: number;
    remake: boolean;
    ncrRows: unknown[];
    operationRows: unknown[];
    siblingStatuses: ProductionJobStatus[];
    sourceNcrId: string | null;
  };

  let world: World;
  let updates: Record<string, unknown>[];
  let logs: Record<string, unknown>[];
  let orderUpdates: Record<string, unknown>[];
  let orderLogs: Record<string, unknown>[];
  let lockModes: unknown[];
  let receivedConditions: SQL[];

  const tx = {
    select: vi.fn((fields: Record<string, unknown>) => {
      const rows = (): unknown[] => {
        if ('usesNgThreshold' in fields) {
          return [
            {
              id: jobId,
              status: world.status,
              quantity: 100,
              ngPercent: 10,
              usesNgThreshold: world.usesNgThreshold,
              productionOrderId,
            },
          ];
        }
        if ('coveredQty' in fields) {
          return world.ncrRows;
        }
        if ('plannedQuantity' in fields) {
          return world.operationRows;
        }
        if ('ncrAction' in fields) {
          return world.remake
            ? [
                {
                  ncrAction: ProductionOrderNcrAction.REMAKE,
                  ncrOriginType: NcrOriginType.OPERATION,
                },
              ]
            : [{ ncrAction: null, ncrOriginType: null }];
        }
        if ('status' in fields) {
          return world.siblingStatuses.map((status) => ({ status }));
        }
        return [{ total: world.received }];
      };
      const chain = {
        from: () => chain,
        leftJoin: () => chain,
        innerJoin: () => chain,
        where: (condition: SQL) => {
          if ('total' in fields) {
            receivedConditions.push(condition);
          }
          return chain;
        },
        for: (mode: unknown) => {
          lockModes.push(mode);
          return chain;
        },
        then: (resolve: (value: unknown[]) => void) => resolve(rows()),
      };
      return chain;
    }),
    update: vi.fn((table: unknown) => ({
      set: (values: Record<string, unknown>) => {
        if (table === productionOrders) {
          orderUpdates.push(values);
          return {
            where: () => ({
              returning: () => Promise.resolve([{ ncrId: world.sourceNcrId }]),
            }),
          };
        }
        updates.push(values);
        world.status = values.status as ProductionJobStatus;
        return { where: () => Promise.resolve() };
      },
    })),
    insert: vi.fn((table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        if (table === productionOrderLogs) {
          orderLogs.push(values);
          return Promise.resolve();
        }
        logs.push(values);
        return Promise.resolve();
      },
    })),
  };

  const sync = (actor: string | null = userId) =>
    syncJobStatus(tx as never as DbTransaction, jobId, actor);
  const expectProductionOrderCompleted = (actor: string | null) => {
    expect(orderUpdates).toEqual([{ status: ProductionOrderStatus.COMPLETED }]);
    expect(orderLogs).toEqual([
      expect.objectContaining({
        productionOrderId,
        action: ProductionOrderLogAction.COMPLETED,
        performedBy: actor,
      }),
    ]);
  };
  const statuses = () => updates.map((update) => update.status);

  beforeEach(() => {
    vi.clearAllMocks();
    world = {
      status: IN_PROGRESS,
      usesNgThreshold: false,
      finishedGoodOpen: 1,
      completedQuantity: 100,
      manualClosedAt: null,
      finalOperationId: 'final-operation-id',
      inspections: 0,
      received: 0,
      transferred: 0,
      remake: false,
      ncrRows: [],
      operationRows: [],
      siblingStatuses: [COMPLETED],
      sourceNcrId: null,
    };
    updates = [];
    logs = [];
    orderUpdates = [];
    orderLogs = [];
    lockModes = [];
    receivedConditions = [];
    vi.mocked(getJobLastStep).mockImplementation(
      () =>
        Promise.resolve({
          operationId: world.finalOperationId,
          completedQuantity: world.completedQuantity,
          manualClosedAt: world.manualClosedAt,
        }) as never,
    );
    vi.mocked(getJobQcCoverage).mockImplementation(
      () => Promise.resolve({ total: world.inspections, open: 0 }) as never,
    );
    vi.mocked(getInspectedQuantityByOperationId).mockImplementation(() =>
      Promise.resolve(world.inspections ? world.completedQuantity : 0),
    );
    vi.mocked(getReceivableOqcQuantitiesByJobId).mockResolvedValue({
      okQty: 88,
      ngQty: 2,
    });
    vi.mocked(getNcrTransferredQtyByJobId).mockImplementation(() =>
      Promise.resolve(world.transferred),
    );
    vi.mocked(countOpenOperations).mockImplementation(() =>
      Promise.resolve(world.finishedGoodOpen),
    );
    vi.mocked(countOpenJobOperations).mockImplementation(() =>
      Promise.resolve(world.finishedGoodOpen),
    );
  });

  it('locks the job and writes nothing when no transition applies', async () => {
    await sync();

    expect(lockModes).toEqual(['no key update']);
    expect(updates).toEqual([]);
    expect(logs).toEqual([]);
    expect(createProductionReceiptForJob).not.toHaveBeenCalled();
  });

  it('writes nothing on a job already COMPLETED', async () => {
    world.status = COMPLETED;
    world.received = 100;

    await sync();

    expect(updates).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('moves to WAITING_QC and logs it without an actor', async () => {
    world.finishedGoodOpen = 0;

    await sync();

    expect(tx.update).toHaveBeenCalledWith(productionJobs);
    expect(tx.insert).toHaveBeenCalledWith(productionJobLogs);
    expect(updates).toEqual([{ status: WAITING_QC }]);
    expect(logs).toEqual([
      {
        productionJobId: jobId,
        action: ProductionJobLogAction.WAITING_QC,
        content:
          'Hoàn thành toàn bộ công đoạn thành phẩm — chuyển sang Yêu cầu QC',
        performedBy: null,
      },
    ]);
  });

  it('keeps going until stable and creates the production receipt on WAITING_DELIVERY', async () => {
    world.finishedGoodOpen = 0;
    world.inspections = 1;

    await sync();

    expect(statuses()).toEqual([WAITING_QC, WAITING_DELIVERY]);
    expect(logs.map((log) => log.action)).toEqual([
      ProductionJobLogAction.WAITING_QC,
      ProductionJobLogAction.WAITING_DELIVERY,
    ]);
    expect(createProductionReceiptForJob).toHaveBeenCalledTimes(1);
    expect(createProductionReceiptForJob).toHaveBeenCalledWith(
      tx,
      jobId,
      userId,
      { okQty: 88, ngQty: 2 },
    );
    expect(orderUpdates).toEqual([]);
  });

  it('lets the receipt follow the job quantity when there is no last step', async () => {
    world.finalOperationId = null;
    world.finishedGoodOpen = 0;
    world.inspections = 1;

    await sync();

    expect(statuses()).toEqual([WAITING_DELIVERY]);
    expect(createProductionReceiptForJob).toHaveBeenCalledWith(
      tx,
      jobId,
      userId,
      undefined,
    );
  });

  it('completes at once when the lots were posted before WAITING_DELIVERY', async () => {
    world.status = WAITING_QC;
    world.finishedGoodOpen = 0;
    world.inspections = 1;
    world.received = 100;

    await sync();

    expect(statuses()).toEqual([WAITING_DELIVERY, COMPLETED]);
    expect(createProductionReceiptForJob).toHaveBeenCalledTimes(1);
    expectProductionOrderCompleted(userId);
  });

  it.each([
    [null, 'Đã nhập kho đủ SL kế hoạch — hoàn thành Job', 100],
    [
      new Date('2026-12-01T00:00:00Z'),
      'Đã nhập kho đủ SL đạt của công đoạn cuối — hoàn thành Job',
      80,
    ],
  ])(
    'completes a received job and its production order (manual close %s)',
    async (manualClosedAt, content, quantity) => {
      world.status = WAITING_DELIVERY;
      world.manualClosedAt = manualClosedAt;
      world.completedQuantity = quantity;
      world.received = quantity;

      await sync();

      expect(updates).toEqual([
        {
          status: COMPLETED,
          completedBy: userId,
          completedAt: expect.any(Date) as Date,
        },
      ]);
      expect(logs).toEqual([
        {
          productionJobId: jobId,
          action: ProductionJobLogAction.COMPLETED,
          content,
          performedBy: userId,
        },
      ]);
      expectProductionOrderCompleted(userId);
    },
  );

  it('counts only POSTED production receipts of the job', async () => {
    world.status = WAITING_DELIVERY;

    await sync();

    expect(new PgDialect().sqlToQuery(receivedConditions[0]).params).toEqual([
      jobId,
      InventoryReceiptType.PRODUCTION,
      InventoryDocumentStatus.POSTED,
    ]);
    expect(updates).toEqual([]);
  });

  it.each([
    [true, 'Hoàn thành Job làm mới cụm — cụm đã trả về Job gốc', 100],
    [
      false,
      'Công đoạn cuối đóng với SL đạt 0 — hoàn thành Job, không có thành phẩm',
      0,
    ],
  ])(
    'completes without a receipt once the FG steps are done (remake %s)',
    async (remake, content, quantity) => {
      world.finishedGoodOpen = 0;
      world.remake = remake;
      world.completedQuantity = quantity;

      await sync();

      expect(updates).toEqual([
        { status: COMPLETED, completedAt: expect.any(Date) as Date },
      ]);
      expect(logs).toEqual([
        {
          productionJobId: jobId,
          action: ProductionJobLogAction.COMPLETED,
          content,
          performedBy: null,
        },
      ]);
      expect(createProductionReceiptForJob).not.toHaveBeenCalled();
      expectProductionOrderCompleted(null);
    },
  );

  it.each([NcrStatus.OPEN, NcrStatus.PENDING_APPROVAL, NcrStatus.REJECTED])(
    'suspends on a %s operation NCR',
    async (status) => {
      world.ncrRows = [
        { productionJobOperationId: 'op-1', status, coveredQty: 0 },
      ];

      await sync();

      expect(statuses()).toEqual([SUSPENDED]);
      expect(logs[0]).toMatchObject({
        action: ProductionJobLogAction.SUSPENDED,
        performedBy: userId,
      });
    },
  );

  it.each([
    ['NG over the allowance and not covered', true, 11, 0, [SUSPENDED]],
    ['NG within the allowance', true, 10, 0, []],
    ['NG over the allowance but covered by NCR', true, 11, 11, []],
    ['a job without the NG threshold', false, 11, 0, []],
  ])(
    'judges %s',
    async (_, usesNgThreshold, rejectedQuantity, coveredQty, expected) => {
      world.usesNgThreshold = usesNgThreshold;
      world.operationRows = [
        {
          id: 'op-1',
          productionJobBomItemId: 'node-1',
          rejectedQuantity,
          plannedQuantity: 100,
        },
      ];
      world.ncrRows = [
        {
          productionJobOperationId: 'op-1',
          status: NcrStatus.CLOSED,
          coveredQty,
        },
      ];

      await sync();

      expect(statuses()).toEqual(expected);
    },
  );

  it('resumes a suspended job and carries on to WAITING_QC', async () => {
    world.status = SUSPENDED;
    world.finishedGoodOpen = 0;

    await sync();

    expect(statuses()).toEqual([IN_PROGRESS, WAITING_QC]);
    expect(logs[0]).toMatchObject({
      action: ProductionJobLogAction.RESUMED,
      performedBy: userId,
    });
  });

  it('keeps the production order open while a sibling job is not COMPLETED', async () => {
    world.status = WAITING_DELIVERY;
    world.received = 100;
    world.sourceNcrId = 'ncr-1';
    world.siblingStatuses = [COMPLETED, WAITING_DELIVERY];

    await sync();

    expect(statuses()).toEqual([COMPLETED]);
    expect(orderUpdates).toEqual([]);
    expect(orderLogs).toEqual([]);
    expect(closeNcrIfProductionOrdersDone).not.toHaveBeenCalled();
  });

  it.each([
    [null, []],
    ['ncr-1', [[tx, 'ncr-1', userId]]],
  ])(
    'tries to close the source NCR of the production order (%s)',
    async (sourceNcrId, expected) => {
      world.status = WAITING_DELIVERY;
      world.received = 100;
      world.sourceNcrId = sourceNcrId;

      await sync();

      expectProductionOrderCompleted(userId);
      expect(vi.mocked(closeNcrIfProductionOrdersDone).mock.calls).toEqual(
        expected,
      );
    },
  );
});
