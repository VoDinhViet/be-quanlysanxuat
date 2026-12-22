import { vi, type Mock } from 'vitest';

import { vnToday } from '../../common/utils/time.js';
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
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query.js';

const operationId = 'job-operation-1';
const jobId = 'job-1';
const now = new Date('2026-11-30T05:00:00Z');

// Hàm này là nguồn ghi duy nhất tiến độ công đoạn gia công ngoài; OS-IN tạo/huỷ và phiếu trả
// NCC sinh từ OS-IN đều gọi nó, nên spec đặt cạnh phiếu nhận.
describe('recomputeOutsourcedOperationProgress', () => {
  let tx: { select: Mock; update: Mock; insert: Mock };
  let setValues: Mock;
  let insertValues: Mock;

  const operation = (overrides: Record<string, unknown> = {}) => ({
    type: OperationType.OUTSOURCE,
    productionJobId: jobId,
    itemType: ProductionJobBomItemType.COMPONENT,
    plannedQuantity: 10,
    ...overrides,
  });
  // Thứ tự đọc: công đoạn, rồi SL nhận và SL trả NCC (song song), rồi (nếu là FG hoàn tất) số công
  // đoạn FG còn dở của Job.
  const queueReads = (
    storedOperation: unknown,
    quantities?: { received: number; returned?: number },
    pendingFinalAssemblyCount?: number,
  ) => {
    tx.select.mockReturnValueOnce(
      chainable(storedOperation ? [storedOperation] : []),
    );
    if (quantities) {
      tx.select
        .mockReturnValueOnce(
          chainable([{ receivedQuantity: quantities.received }]),
        )
        .mockReturnValueOnce(
          chainable([{ returnedQuantity: quantities.returned ?? 0 }]),
        );
    }
    if (pendingFinalAssemblyCount !== undefined) {
      tx.select.mockReturnValueOnce(
        chainable([{ total: pendingFinalAssemblyCount }]),
      );
    }
    if (pendingFinalAssemblyCount === 0) {
      // Job của LSX thường, không phải Job làm mới cụm.
      tx.select.mockReturnValueOnce(
        chainable([{ ncrAction: null, ncrOriginType: null }]),
      );
    }
  };
  const progressWritten = () =>
    (setValues.mock.calls[0] as Record<string, unknown>[])[0];
  const recompute = () =>
    recomputeOutsourcedOperationProgress(tx as never, operationId);

  beforeEach(() => {
    vi.useFakeTimers({
      now,
      toFake: ['Date'],
    });
    setValues = vi.fn((): unknown => chainable([{ id: jobId }]));
    insertValues = vi.fn((): unknown => chainable(undefined));
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing for an operation that no longer exists', async () => {
    queueReads(null);

    await recompute();

    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('does not overwrite the hand-reported progress of an in-house operation', async () => {
    queueReads(operation({ type: OperationType.INHOUSE }));

    await recompute();

    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('writes the received quantity and no completion date while it is short of the planned quantity', async () => {
    queueReads(operation(), { received: 6 });

    await recompute();

    expect(tx.update).toHaveBeenCalledWith(productionJobOperations);
    expect(progressWritten()).toEqual({
      completedQuantity: 6,
      completedDate: null,
      lastReportedAt: now,
    });
  });

  it('clears a completion date that a cancelled receipt or a return took back', async () => {
    queueReads(operation(), { received: 4, returned: 4 });

    await recompute();

    expect(progressWritten()).toMatchObject({
      completedQuantity: 0,
      completedDate: null,
    });
  });

  it('subtracts the quantity returned to the supplier', async () => {
    queueReads(operation(), { received: 10, returned: 3 });

    await recompute();

    expect(progressWritten()).toMatchObject({
      completedQuantity: 7,
      completedDate: null,
    });
  });

  it('floors the completed quantity at zero when more was returned than received', async () => {
    queueReads(operation(), { received: 2, returned: 5 });

    await recompute();

    expect(progressWritten()).toMatchObject({ completedQuantity: 0 });
  });

  it('sets the completion date to today in Vietnam once the planned quantity is reached', async () => {
    queueReads(operation(), { received: 10 });

    await recompute();

    expect(progressWritten()).toMatchObject({
      completedQuantity: 10,
      completedDate: vnToday(),
    });
  });

  it('does not close the job when a component operation completes', async () => {
    queueReads(operation(), { received: 10 });

    await recompute();

    expect(tx.select).toHaveBeenCalledTimes(3);
    expect(tx.update).toHaveBeenCalledTimes(1);
  });

  describe('operation of the final assembly node', () => {
    const finalAssembly = () =>
      operation({ itemType: ProductionJobBomItemType.FG });

    it('does not look at the job while the planned quantity is not reached', async () => {
      queueReads(finalAssembly(), { received: 9 });

      await recompute();

      expect(tx.select).toHaveBeenCalledTimes(3);
      expect(tx.update).toHaveBeenCalledTimes(1);
    });

    it('leaves the job in progress while another final assembly operation is open', async () => {
      queueReads(finalAssembly(), { received: 10 }, 1);

      await recompute();

      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('moves the job to WAITING_QC and logs it when this was the last open operation', async () => {
      queueReads(finalAssembly(), { received: 10 }, 0);

      await recompute();

      expect(tx.update).toHaveBeenNthCalledWith(2, productionJobs);
      expect(setValues).toHaveBeenNthCalledWith(2, {
        status: ProductionJobStatus.WAITING_QC,
      });
      expect(tx.insert).toHaveBeenCalledWith(productionJobLogs);
      expect(insertValues).toHaveBeenCalledWith({
        productionJobId: jobId,
        action: ProductionJobLogAction.WAITING_QC,
        content: expect.any(String) as string,
        performedBy: null,
      });
    });

    it('writes no log when the job was no longer IN_PROGRESS', async () => {
      queueReads(finalAssembly(), { received: 10 }, 0);
      setValues
        .mockReturnValueOnce(chainable(undefined))
        .mockReturnValueOnce(chainable([]));

      await recompute();

      expect(tx.update).toHaveBeenCalledTimes(2);
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });
});
