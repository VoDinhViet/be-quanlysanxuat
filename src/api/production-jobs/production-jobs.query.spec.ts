import { vi } from 'vitest';

import {
  OperationType,
  ProductionJobBomItemType,
  productionJobOperations,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  productionOrders,
  ProductionOrderStatus,
  OperationQuantitySource,
} from '../../database/schemas/index.js';
import { recordOperationQuantity } from './production-job-operation-quantity.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { closeNcrIfProductionOrdersDone } from '../ncrs/ncrs.write.js';
import {
  completeProductionOrderIfJobsDone,
  countOpenJobOperations,
  recomputeOutsourcedOperationProgress,
} from './production-jobs.query.js';

vi.mock('./production-job-operation-quantity.js', () => ({
  recordOperationQuantity: vi.fn(),
}));

const chain = (result: unknown): object => chainable(result) as object;

vi.mock('../../common/utils/time.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/time.js')),
  vnToday: vi.fn(() => new Date('2026-12-06T00:00:00Z')),
}));

vi.mock('../ncrs/ncrs.write.js', () => ({
  closeNcrIfProductionOrdersDone: vi.fn(),
}));

const jobId = 'job-1';
const operationId = 'operation-1';
const userId = 'user-1';

function buildTx(selectResults: unknown[]) {
  const queue = [...selectResults];
  const inserts: { table: unknown; values: unknown }[] = [];
  const updates: { table: unknown; values: unknown }[] = [];

  const tx = {
    select: vi.fn(() => chain(queue.shift())),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((values: unknown) => {
        updates.push({ table, values });
        return chain(queue.shift());
      }),
    })),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((values: unknown) => {
        inserts.push({ table, values });
        return chain(undefined);
      }),
    })),
  };

  return { tx: tx as never, txMock: tx, inserts, updates };
}

describe('production-jobs.query', () => {
  describe('countOpenJobOperations', () => {
    it('answers the number of operations without a completed date', async () => {
      const { tx } = buildTx([[{ total: 3 }]]);

      await expect(countOpenJobOperations(tx, jobId)).resolves.toBe(3);
    });
  });

  describe('recomputeOutsourcedOperationProgress', () => {
    beforeEach(() => vi.mocked(recordOperationQuantity).mockReset());

    const recordedChange = (completedQuantityDelta: number) => ({
      productionJobOperationId: operationId,
      completedQuantityDelta,
      rejectedQuantityDelta: 0,
      source: OperationQuantitySource.OUTSOURCING_RECEIPT,
      userId,
    });

    const outsourcedOperation = (overrides: Record<string, unknown> = {}) => ({
      type: OperationType.OUTSOURCE,
      productionJobId: jobId,
      completedQuantity: 0,
      itemType: ProductionJobBomItemType.COMPONENT,
      plannedQuantity: 10,
      ...overrides,
    });

    const progressSelects = (
      operation: unknown,
      receivedQuantity: number,
      returnedQuantity: number,
    ) => [[operation], [{ receivedQuantity }], [{ returnedQuantity }]];

    it('does nothing when the operation no longer exists', async () => {
      const { tx, txMock } = buildTx([[]]);

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(txMock.select).toHaveBeenCalledTimes(1);
      expect(txMock.update).not.toHaveBeenCalled();
    });

    it('leaves an INHOUSE operation alone so hand reports are not overwritten', async () => {
      const { tx, txMock } = buildTx([
        [outsourcedOperation({ type: OperationType.INHOUSE })],
      ]);

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(txMock.select).toHaveBeenCalledTimes(1);
      expect(txMock.update).not.toHaveBeenCalled();
    });

    it('completes the operation with today in Vietnam when the net received quantity reaches the plan', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 12, 2),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(updates).toEqual([
        {
          table: productionJobOperations,
          values: {
            completedDate: new Date('2026-12-06T00:00:00Z'),
            lastReportedAt: expect.any(Date) as Date,
          },
        },
      ]);
      expect(recordOperationQuantity).toHaveBeenCalledWith(
        tx,
        recordedChange(10),
      );
    });

    it.each([
      ['only what changed since last time', 4, 10, 6],
      ['a negative change after a return', 10, 7, -3],
      ['a change free of float noise', 0.1, 0.3, 0.2],
    ])('records %s', async (_, completedQuantity, received, delta) => {
      const { tx } = buildTx(
        progressSelects(
          outsourcedOperation({ completedQuantity }),
          received,
          0,
        ),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(recordOperationQuantity).toHaveBeenCalledWith(
        tx,
        recordedChange(delta),
      );
    });

    it('records nothing when the received quantity did not move', async () => {
      const { tx } = buildTx(
        progressSelects(outsourcedOperation({ completedQuantity: 10 }), 10, 0),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(recordOperationQuantity).not.toHaveBeenCalled();
    });

    it('subtracts what went back to the supplier and keeps the operation open when short', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 10, 4),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(updates[0].values).toMatchObject({
        completedDate: null,
      });

      expect(recordOperationQuantity).toHaveBeenCalledWith(
        tx,
        recordedChange(6),
      );
    });

    it('never goes below 0 when more was returned than received', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 3, 5),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(updates[0].values).toMatchObject({
        completedDate: null,
      });

      expect(recordOperationQuantity).not.toHaveBeenCalled();
    });

    it('reopens a completed operation when a return drops the net quantity below the plan', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 10, 1),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId, userId);

      expect(updates[0].values).toMatchObject({
        completedDate: null,
      });

      expect(recordOperationQuantity).toHaveBeenCalledWith(
        tx,
        recordedChange(9),
      );
    });

    it.each([ProductionJobBomItemType.COMPONENT, ProductionJobBomItemType.FG])(
      'answers the job id of a %s operation and leaves the job to the caller',
      async (itemType) => {
        const { tx, txMock } = buildTx(
          progressSelects(outsourcedOperation({ itemType }), 10, 0),
        );

        await expect(
          recomputeOutsourcedOperationProgress(tx, operationId, userId),
        ).resolves.toBe(jobId);
        expect(txMock.select).toHaveBeenCalledTimes(3);
        expect(txMock.update).toHaveBeenCalledTimes(1);
        expect(txMock.insert).not.toHaveBeenCalled();
      },
    );
  });

  describe('completeProductionOrderIfJobsDone', () => {
    const productionOrderId = 'production-order-1';

    beforeEach(() => vi.mocked(closeNcrIfProductionOrdersDone).mockReset());

    const jobsIn = (...statuses: ProductionJobStatus[]) =>
      statuses.map((status) => ({ status }));

    it('keeps the production order open while a sibling job is not COMPLETED', async () => {
      const { tx, txMock } = buildTx([
        jobsIn(
          ProductionJobStatus.COMPLETED,
          ProductionJobStatus.WAITING_DELIVERY,
        ),
      ]);

      await completeProductionOrderIfJobsDone(tx, productionOrderId, userId);

      expect(txMock.update).not.toHaveBeenCalled();
      expect(txMock.insert).not.toHaveBeenCalled();
      expect(closeNcrIfProductionOrdersDone).not.toHaveBeenCalled();
    });

    it('completes the production order with a log when every job is COMPLETED', async () => {
      const { tx, updates, inserts } = buildTx([
        jobsIn(ProductionJobStatus.COMPLETED),
        [{ ncrId: null }],
      ]);

      await completeProductionOrderIfJobsDone(tx, productionOrderId, userId);

      expect(updates).toEqual([
        {
          table: productionOrders,
          values: { status: ProductionOrderStatus.COMPLETED },
        },
      ]);
      expect(inserts).toEqual([
        {
          table: productionOrderLogs,
          values: expect.objectContaining({
            productionOrderId,
            action: ProductionOrderLogAction.COMPLETED,
            performedBy: userId,
          }) as unknown,
        },
      ]);
      expect(closeNcrIfProductionOrdersDone).not.toHaveBeenCalled();
    });

    it('also tries to close the source NCR when the production order came from one', async () => {
      const { tx } = buildTx([
        jobsIn(ProductionJobStatus.COMPLETED),
        [{ ncrId: 'ncr-1' }],
      ]);

      await completeProductionOrderIfJobsDone(tx, productionOrderId, userId);

      expect(closeNcrIfProductionOrdersDone).toHaveBeenCalledWith(
        tx,
        'ncr-1',
        userId,
      );
    });
  });
});
