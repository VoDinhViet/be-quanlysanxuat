import { vi } from 'vitest';

import {
  OperationType,
  ProductionJobBomItemType,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  closeJobIfFinalAssemblyDone,
  countPendingJobOperations,
  recomputeOutsourcedOperationProgress,
} from './production-jobs.query.js';

const chain = (result: unknown): object => chainable(result) as object;

vi.mock('../../common/utils/time.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/time.js')),
  vnToday: vi.fn(() => new Date('2026-12-06T00:00:00Z')),
}));

// Chỉ phần quyết định theo kết quả đếm/cộng và những gì được ghi. Việc đếm công đoạn FG chưa xong,
// cộng SL OS-IN `POSTED` trừ SL trả NCC `POSTED` nằm trong SQL nên cần DB.

const jobId = 'job-1';
const operationId = 'operation-1';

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
  describe('closeJobIfFinalAssemblyDone', () => {
    it('does nothing while an FG operation is still open', async () => {
      const { tx, txMock } = buildTx([[{ total: 2 }]]);

      await closeJobIfFinalAssemblyDone(tx, jobId);

      expect(txMock.update).not.toHaveBeenCalled();
      expect(txMock.insert).not.toHaveBeenCalled();
    });

    it('moves the job to WAITING_QC and logs it without an actor once every FG operation is done', async () => {
      const { tx, inserts, updates } = buildTx([
        [{ total: 0 }],
        [
          {
            productionOrderId: 'production-order-1',
            ncrAction: null,
            ncrOriginType: null,
          },
        ],
        [{ id: jobId }],
      ]);

      await closeJobIfFinalAssemblyDone(tx, jobId);

      expect(updates).toEqual([
        {
          table: productionJobs,
          values: { status: ProductionJobStatus.WAITING_QC },
        },
      ]);
      expect(inserts).toEqual([
        {
          table: productionJobLogs,
          values: {
            productionJobId: jobId,
            action: ProductionJobLogAction.WAITING_QC,
            content:
              'Hoàn thành toàn bộ công đoạn thành phẩm — chuyển sang Yêu cầu QC',
            performedBy: null,
          },
        },
      ]);
    });

    it('writes no log when the conditional update matches no job (not IN_PROGRESS any more)', async () => {
      const { tx, txMock, updates } = buildTx([
        [{ total: 0 }],
        [
          {
            productionOrderId: 'production-order-1',
            ncrAction: null,
            ncrOriginType: null,
          },
        ],
        [],
      ]);

      await closeJobIfFinalAssemblyDone(tx, jobId);

      expect(updates).toHaveLength(1);
      expect(txMock.insert).not.toHaveBeenCalled();
    });
  });

  describe('countPendingJobOperations', () => {
    it('answers the number of operations without a completed date', async () => {
      const { tx } = buildTx([[{ total: 3 }]]);

      await expect(countPendingJobOperations(tx, jobId)).resolves.toBe(3);
    });
  });

  describe('recomputeOutsourcedOperationProgress', () => {
    const outsourcedOperation = (overrides: Record<string, unknown> = {}) => ({
      type: OperationType.OUTSOURCE,
      productionJobId: jobId,
      itemType: ProductionJobBomItemType.COMPONENT,
      plannedQuantity: 10,
      ...overrides,
    });

    // Thứ tự select: công đoạn, SL nhận về, SL đã trả NCC.
    const progressSelects = (
      operation: unknown,
      receivedQuantity: number,
      returnedQuantity: number,
    ) => [[operation], [{ receivedQuantity }], [{ returnedQuantity }]];

    it('does nothing when the operation no longer exists', async () => {
      const { tx, txMock } = buildTx([[]]);

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(txMock.select).toHaveBeenCalledTimes(1);
      expect(txMock.update).not.toHaveBeenCalled();
    });

    it('leaves an INHOUSE operation alone so hand reports are not overwritten', async () => {
      const { tx, txMock } = buildTx([
        [outsourcedOperation({ type: OperationType.INHOUSE })],
      ]);

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(txMock.select).toHaveBeenCalledTimes(1);
      expect(txMock.update).not.toHaveBeenCalled();
    });

    it('completes the operation with today in Vietnam when the net received quantity reaches the plan', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 12, 2),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(updates).toEqual([
        {
          table: productionJobOperations,
          values: {
            completedQuantity: 10,
            completedDate: new Date('2026-12-06T00:00:00Z'),
            lastReportedAt: expect.any(Date) as Date,
          },
        },
      ]);
    });

    it('subtracts what went back to the supplier and keeps the operation open when short', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 10, 4),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(updates[0].values).toMatchObject({
        completedQuantity: 6,
        completedDate: null,
      });
    });

    it('never goes below 0 when more was returned than received', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 3, 5),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(updates[0].values).toMatchObject({
        completedQuantity: 0,
        completedDate: null,
      });
    });

    it('reopens a completed operation when a return drops the net quantity below the plan', async () => {
      const { tx, updates } = buildTx(
        progressSelects(outsourcedOperation(), 10, 1),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(updates[0].values).toMatchObject({
        completedQuantity: 9,
        completedDate: null,
      });
    });

    it('does not look at the job when a completed operation belongs to a component node', async () => {
      const { tx, txMock } = buildTx(
        progressSelects(outsourcedOperation(), 10, 0),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(txMock.select).toHaveBeenCalledTimes(3);
      expect(txMock.update).toHaveBeenCalledTimes(1);
    });

    it('does not look at the job when an FG operation is still short', async () => {
      const { tx, txMock } = buildTx(
        progressSelects(
          outsourcedOperation({ itemType: ProductionJobBomItemType.FG }),
          4,
          0,
        ),
      );

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(txMock.select).toHaveBeenCalledTimes(3);
      expect(txMock.update).toHaveBeenCalledTimes(1);
    });

    it('closes the job to WAITING_QC when a completed FG operation was the last one open', async () => {
      const { tx, updates, inserts } = buildTx([
        ...progressSelects(
          outsourcedOperation({ itemType: ProductionJobBomItemType.FG }),
          10,
          0,
        ),
        undefined,
        [{ total: 0 }],
        [
          {
            productionOrderId: 'production-order-1',
            ncrAction: null,
            ncrOriginType: null,
          },
        ],
        [{ id: jobId }],
      ]);

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(updates.map((update) => update.table)).toEqual([
        productionJobOperations,
        productionJobs,
      ]);
      expect(updates[1].values).toEqual({
        status: ProductionJobStatus.WAITING_QC,
      });
      expect(inserts).toHaveLength(1);
    });

    it('keeps the job open when a completed FG operation leaves another FG operation open', async () => {
      const { tx, updates, inserts } = buildTx([
        ...progressSelects(
          outsourcedOperation({ itemType: ProductionJobBomItemType.FG }),
          10,
          0,
        ),
        undefined,
        [{ total: 1 }],
      ]);

      await recomputeOutsourcedOperationProgress(tx, operationId);

      expect(updates).toHaveLength(1);
      expect(inserts).toEqual([]);
    });
  });
});
