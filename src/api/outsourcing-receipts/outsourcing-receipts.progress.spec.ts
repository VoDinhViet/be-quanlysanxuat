import { vi, type Mock } from 'vitest';

import { vnToday } from '../../common/utils/time.js';
import {
  OperationType,
  ProductionJobBomItemType,
  productionJobOperations,
  OperationQuantitySource,
} from '../../database/schemas/index.js';
import { recordOperationQuantity } from '../production-jobs/production-job-operation-quantity.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query.js';

vi.mock('../production-jobs/production-job-operation-quantity.js', () => ({
  recordOperationQuantity: vi.fn(),
}));

const operationId = 'job-operation-1';
const jobId = 'job-1';
const userId = 'user-1';
const now = new Date('2026-11-30T05:00:00Z');

describe('recomputeOutsourcedOperationProgress', () => {
  let tx: { select: Mock; update: Mock; insert: Mock };
  let setValues: Mock;
  let insertValues: Mock;

  const operation = (overrides: Record<string, unknown> = {}) => ({
    type: OperationType.OUTSOURCE,
    productionJobId: jobId,
    completedQuantity: 0,
    itemType: ProductionJobBomItemType.COMPONENT,
    plannedQuantity: 10,
    ...overrides,
  });
  const queueReads = (
    storedOperation: unknown,
    quantities?: { received: number; returned?: number },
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
  };
  const progressWritten = () =>
    (setValues.mock.calls[0] as Record<string, unknown>[])[0];
  const recompute = () =>
    recomputeOutsourcedOperationProgress(tx as never, operationId, userId);

  const expectRecorded = (completedQuantityDelta: number) =>
    expect(recordOperationQuantity).toHaveBeenCalledWith(tx, {
      productionJobOperationId: operationId,
      completedQuantityDelta,
      rejectedQuantityDelta: 0,
      source: OperationQuantitySource.OUTSOURCING_RECEIPT,
      userId,
    });

  beforeEach(() => {
    vi.mocked(recordOperationQuantity).mockReset();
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
      completedDate: null,
      lastReportedAt: now,
    });
    expectRecorded(6);
  });

  it('clears a completion date that a cancelled receipt or a return took back', async () => {
    queueReads(operation({ completedQuantity: 4 }), {
      received: 4,
      returned: 4,
    });

    await recompute();

    expect(progressWritten()).toMatchObject({
      completedDate: null,
    });
    expectRecorded(-4);
  });

  it('subtracts the quantity returned to the supplier', async () => {
    queueReads(operation(), { received: 10, returned: 3 });

    await recompute();

    expect(progressWritten()).toMatchObject({
      completedDate: null,
    });
    expectRecorded(7);
  });

  it('floors the completed quantity at zero when more was returned than received', async () => {
    queueReads(operation({ completedQuantity: 3 }), {
      received: 2,
      returned: 5,
    });

    await recompute();
    expectRecorded(-3);
  });

  it('sets the completion date to today in Vietnam once the planned quantity is reached', async () => {
    queueReads(operation(), { received: 10 });

    await recompute();

    expect(progressWritten()).toMatchObject({
      completedDate: vnToday(),
    });
    expectRecorded(10);
  });

  it.each([ProductionJobBomItemType.COMPONENT, ProductionJobBomItemType.FG])(
    'answers the job id of a %s operation and leaves the job to the caller',
    async (itemType) => {
      queueReads(operation({ itemType }), { received: 10 });

      await expect(recompute()).resolves.toBe(jobId);
      expect(tx.select).toHaveBeenCalledTimes(3);
      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(tx.insert).not.toHaveBeenCalled();
    },
  );
});
