import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi } from 'vitest';

import type { DbTransaction } from '../../database/database.type.js';
import {
  OperationQuantitySource,
  productionJobOperationQuantityLogs,
  productionJobOperations,
} from '../../database/schemas/index.js';
import {
  recordOperationQuantity,
  type OperationQuantityChange,
} from './production-job-operation-quantity.js';

const change = (
  overrides: Partial<OperationQuantityChange> = {},
): OperationQuantityChange => ({
  productionJobOperationId: 'operation-id',
  completedQuantityDelta: 4,
  rejectedQuantityDelta: -4,
  source: OperationQuantitySource.SPECIAL_ACCEPTANCE,
  ncrId: 'ncr-id',
  userId: 'user-id',
  ...overrides,
});

const sqlOf = (value: unknown) => new PgDialect().sqlToQuery(value as SQL);

function buildTx(updatedOperations: { id: string }[]) {
  const set = vi.fn<(values: Record<string, unknown>) => unknown>();
  const where = vi.fn<(condition: SQL) => unknown>();
  const values = vi.fn().mockResolvedValue(undefined);
  set.mockReturnValue({ where });
  where.mockReturnValue({
    returning: () => Promise.resolve(updatedOperations),
  });
  const tx = {
    update: vi.fn(() => ({ set })),
    insert: vi.fn(() => ({ values })),
  };

  return { tx: tx as never as DbTransaction, txMock: tx, set, where, values };
}

describe('recordOperationQuantity', () => {
  it('adds the deltas to the stored quantities in the database', async () => {
    const { tx, txMock, set } = buildTx([{ id: 'operation-id' }]);

    await recordOperationQuantity(tx, change());

    expect(txMock.update).toHaveBeenCalledWith(productionJobOperations);
    const { completedQuantity, rejectedQuantity } = set.mock.calls[0][0];
    expect(sqlOf(completedQuantity)).toMatchObject({
      sql: '"production_job_operations"."completed_quantity" + $1',
      params: [4],
    });
    expect(sqlOf(rejectedQuantity)).toMatchObject({
      sql: '"production_job_operations"."rejected_quantity" + $1',
      params: [-4],
    });
  });

  it('only updates the given operation while its NG stays at zero or more', async () => {
    const { tx, where } = buildTx([{ id: 'operation-id' }]);

    await recordOperationQuantity(tx, change());

    const condition = sqlOf(where.mock.calls[0][0]);
    expect(condition.sql).toContain(
      '"production_job_operations"."rejected_quantity" >= ',
    );
    expect(condition.params).toEqual(['operation-id', '4']);
  });

  it.each<[string, Partial<OperationQuantityChange>]>([
    [
      'a worker report',
      {
        source: OperationQuantitySource.WORKER_REPORT,
        rejectedQuantityDelta: 1,
        reportId: 'report-id',
        ncrId: undefined,
      },
    ],
    [
      'an outsourcing receipt without an actor',
      {
        source: OperationQuantitySource.OUTSOURCING_RECEIPT,
        rejectedQuantityDelta: 0,
        ncrId: undefined,
        userId: null,
      },
    ],
    ['a special acceptance', {}],
    ['a remake return', { source: OperationQuantitySource.REMAKE_RETURN }],
  ])('logs %s and answers true', async (_, overrides) => {
    const { tx, txMock, values } = buildTx([{ id: 'operation-id' }]);
    const { userId, ...quantityLog } = change(overrides);

    await expect(recordOperationQuantity(tx, change(overrides))).resolves.toBe(
      true,
    );

    expect(txMock.insert).toHaveBeenCalledWith(
      productionJobOperationQuantityLogs,
    );
    expect(values).toHaveBeenCalledWith({
      ...quantityLog,
      createdBy: userId,
    });
  });

  it('answers false and logs nothing when the NG would go negative', async () => {
    const { tx, txMock } = buildTx([]);

    await expect(recordOperationQuantity(tx, change())).resolves.toBe(false);

    expect(txMock.insert).not.toHaveBeenCalled();
  });
});
