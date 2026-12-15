import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
} from '../../database/schemas/index.js';
import {
  areReceiptIqcInspectionsCompleted,
  hasPendingIqcForItems,
} from './iqc.query.js';

// Ghi lại đối số của từng mắt xích trong chuỗi select; chuỗi `await` được thì trả về `result`.
function recordedSelect(result: unknown) {
  const calls: Record<string, unknown[]> = {};
  const chain: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'then') {
          return (resolve: (value: unknown) => void) => resolve(result);
        }
        return (...args: unknown[]) => {
          calls[String(property)] = args;
          return chain;
        };
      },
    },
  );
  return { select: vi.fn(() => chain), calls };
}

const whereOf = (calls: Record<string, unknown[]>) =>
  new PgDialect().sqlToQuery(calls.where[0] as SQL);

describe('hasPendingIqcForItems', () => {
  it('returns false without querying when the item list is empty', async () => {
    const { select } = recordedSelect([]);

    const hasPending = await hasPendingIqcForItems(
      { select } as never as Database,
      {
        itemIds: [],
      },
    );

    expect(hasPending).toBe(false);
    expect(select).not.toHaveBeenCalled();
  });

  it('returns true when an unfinished inspection exists', async () => {
    const { select } = recordedSelect([{ one: 1 }]);

    const hasPending = await hasPendingIqcForItems(
      { select } as never as Database,
      {
        itemIds: ['item-1'],
      },
    );

    expect(hasPending).toBe(true);
  });

  it('returns false when no unfinished inspection exists', async () => {
    const { select } = recordedSelect([]);

    const hasPending = await hasPendingIqcForItems(
      { select } as never as Database,
      {
        itemIds: ['item-1'],
      },
    );

    expect(hasPending).toBe(false);
  });

  it('stops at the first unfinished inspection', async () => {
    const { select, calls } = recordedSelect([]);

    await hasPendingIqcForItems({ select } as never as Database, {
      itemIds: ['item-1'],
    });

    expect(calls.limit).toEqual([1]);
  });

  it('filters IQC inspections of the given items, leaving out completed and cancelled ones', async () => {
    const { select, calls } = recordedSelect([]);

    await hasPendingIqcForItems({ select } as never as Database, {
      itemIds: ['item-1', 'item-2'],
    });

    const { sql: whereSql, params } = whereOf(calls);
    expect(params).toEqual([
      QualityInspectionType.IQC,
      'item-1',
      'item-2',
      QualityInspectionStatus.COMPLETED,
      QualityInspectionStatus.CANCELLED,
    ]);
    expect(whereSql).toContain('not in');
  });

  it('only gates on inspections that come from an inventory receipt', async () => {
    const { select, calls } = recordedSelect([]);

    await hasPendingIqcForItems({ select } as never as Database, {
      itemIds: ['item-1'],
    });

    const joinCondition = new PgDialect().sqlToQuery(calls.innerJoin[1] as SQL);
    expect(joinCondition.params).toEqual([
      QualityInspectionOriginType.INVENTORY_RECEIPT,
    ]);
  });
});

describe('areReceiptIqcInspectionsCompleted', () => {
  const completedBy = async (statuses: QualityInspectionStatus[]) => {
    const { select } = recordedSelect(statuses.map((status) => ({ status })));
    return areReceiptIqcInspectionsCompleted(
      { select } as never as DbTransaction,
      'receipt-1',
    );
  };

  it('is false when the receipt has no inspection', async () => {
    expect(await completedBy([])).toBe(false);
  });

  it('is true when every inspection is completed', async () => {
    expect(
      await completedBy([
        QualityInspectionStatus.COMPLETED,
        QualityInspectionStatus.COMPLETED,
      ]),
    ).toBe(true);
  });

  it.each([
    QualityInspectionStatus.DRAFT,
    QualityInspectionStatus.PENDING,
    QualityInspectionStatus.IN_PROGRESS,
  ] as const)('is false while one inspection is %s', async (status) => {
    expect(await completedBy([QualityInspectionStatus.COMPLETED, status])).toBe(
      false,
    );
  });

  it('filters the IQC inspections of the receipt and leaves cancelled ones out', async () => {
    const { select, calls } = recordedSelect([]);

    await areReceiptIqcInspectionsCompleted(
      { select } as never as DbTransaction,
      'receipt-1',
    );

    expect(whereOf(calls).params).toEqual([
      QualityInspectionType.IQC,
      QualityInspectionOriginType.INVENTORY_RECEIPT,
      'receipt-1',
      QualityInspectionStatus.CANCELLED,
    ]);
  });
});
