import { vi } from 'vitest';

import {
  OperationQuantitySource,
  OperationType,
  ProductionJobBomItemType,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { recordOperationQuantity } from './production-job-operation-quantity.js';
import { syncOutsourcedOperations } from './production-job-outsourced-operations.js';
import { syncJobStatus } from './production-job-status.js';

vi.mock('./production-job-operation-quantity.js', () => ({
  recordOperationQuantity: vi.fn(),
}));
vi.mock('./production-job-status.js', () => ({ syncJobStatus: vi.fn() }));

const chain = (result: unknown): object => chainable(result) as object;

const jobId = 'job-1';
const operationId = 'operation-1';
const userId = 'user-1';

function buildTx(selectResults: unknown[]) {
  const queue = [...selectResults];

  const tx = {
    select: vi.fn(() => chain(queue.shift())),
    update: vi.fn(),
    insert: vi.fn(),
  };

  return { tx: tx as never, txMock: tx };
}

describe('syncOutsourcedOperations', () => {
  beforeEach(() => vi.clearAllMocks());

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
    ...overrides,
  });

  const progressSelects = (
    operation: unknown,
    receivedQuantity: number,
    returnedQuantity: number,
  ) => [[operation], [{ receivedQuantity }], [{ returnedQuantity }]];

  it('does nothing when the operation no longer exists', async () => {
    const { tx, txMock } = buildTx([[]]);

    await syncOutsourcedOperations(tx, [operationId], userId);

    expect(txMock.select).toHaveBeenCalledTimes(1);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('leaves an INHOUSE operation alone so hand reports are not overwritten', async () => {
    const { tx, txMock } = buildTx([
      [outsourcedOperation({ type: OperationType.INHOUSE })],
    ]);

    await syncOutsourcedOperations(tx, [operationId], userId);

    expect(txMock.select).toHaveBeenCalledTimes(1);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('records the received quantity minus what went back to the supplier', async () => {
    const { tx } = buildTx(progressSelects(outsourcedOperation(), 12, 2));

    await syncOutsourcedOperations(tx, [operationId], userId);

    expect(recordOperationQuantity).toHaveBeenCalledWith(
      tx,
      recordedChange(10),
    );
  });

  it.each([
    ['only what changed since last time', 4, 10, 6],
    ['a negative change after a return', 10, 7, -3],
    ['a change free of float noise', 0.1, 0.3, 0.2],
    ['everything taken back', 4, 0, -4],
  ])('records %s', async (_, completedQuantity, received, delta) => {
    const { tx } = buildTx(
      progressSelects(outsourcedOperation({ completedQuantity }), received, 0),
    );

    await syncOutsourcedOperations(tx, [operationId], userId);

    expect(recordOperationQuantity).toHaveBeenCalledWith(
      tx,
      recordedChange(delta),
    );
  });

  it('records nothing when the received quantity did not move', async () => {
    const { tx } = buildTx(
      progressSelects(outsourcedOperation({ completedQuantity: 10 }), 10, 0),
    );

    await syncOutsourcedOperations(tx, [operationId], userId);

    expect(recordOperationQuantity).not.toHaveBeenCalled();
  });

  it('never goes below 0 when more was returned than received', async () => {
    const { tx } = buildTx(progressSelects(outsourcedOperation(), 3, 5));

    await syncOutsourcedOperations(tx, [operationId], userId);

    expect(recordOperationQuantity).not.toHaveBeenCalled();
  });

  it.each([ProductionJobBomItemType.COMPONENT, ProductionJobBomItemType.FG])(
    'syncs the job of a %s operation without writing to the job itself',
    async (itemType) => {
      const { tx, txMock } = buildTx(
        progressSelects(outsourcedOperation({ itemType }), 10, 0),
      );

      await syncOutsourcedOperations(tx, [operationId], userId);

      expect(vi.mocked(syncJobStatus).mock.calls).toEqual([
        [tx, jobId, userId],
      ]);
      expect(txMock.select).toHaveBeenCalledTimes(3);
      expect(txMock.update).not.toHaveBeenCalled();
      expect(txMock.insert).not.toHaveBeenCalled();
    },
  );

  it('recomputes each operation once, skips lines with none, then syncs each job once in a fixed order', async () => {
    const inJob = (productionJobId: string) =>
      progressSelects(outsourcedOperation({ productionJobId }), 10, 0);
    const { tx } = buildTx([
      ...inJob('job-2'),
      ...inJob('job-1'),
      ...inJob('job-2'),
    ]);

    await syncOutsourcedOperations(
      tx,
      ['op-3', null, 'op-1', 'op-2', 'op-1'],
      userId,
    );

    expect(
      vi
        .mocked(recordOperationQuantity)
        .mock.calls.map(([, change]) => change.productionJobOperationId),
    ).toEqual(['op-1', 'op-2', 'op-3']);
    expect(vi.mocked(syncJobStatus).mock.calls).toEqual([
      [tx, 'job-1', userId],
      [tx, 'job-2', userId],
    ]);
    expect(
      vi.mocked(recordOperationQuantity).mock.invocationCallOrder[2],
    ).toBeLessThan(vi.mocked(syncJobStatus).mock.invocationCallOrder[0]);
  });
});
