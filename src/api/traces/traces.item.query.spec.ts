import { vi } from 'vitest';

import type { DbTransaction } from '../../database/database.type.js';
import { BOM_TREE_LIMIT, TRACE_STEP_LIMIT } from './traces.constant.js';
import {
  findBomOperations,
  findBomTree,
  findItemsByCode,
  findProductsUsingItems,
} from './traces.item.query.js';

// Chỉ phần JS quanh câu SQL: giới hạn số dòng và trả nguyên kết quả. Join BOM, cây theo level,
// tồn kho và lọc đề nghị/đơn mua còn mở cần DB.

// Chuỗi truy vấn ghi lại đối số từng mắt xích; await ở bất kỳ mắt xích nào ra `result`
function recordedQuery(result: unknown) {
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
  return {
    calls,
    asTx: { select: vi.fn(() => chain) } as unknown as DbTransaction,
  };
}

describe('row limits', () => {
  it.each([
    ['findItemsByCode', 3, (tx: DbTransaction) => findItemsByCode(tx, 'VT-1')],
    [
      'findProductsUsingItems',
      TRACE_STEP_LIMIT,
      (tx: DbTransaction) => findProductsUsingItems(tx, ['item-1']),
    ],
    [
      'findBomTree',
      BOM_TREE_LIMIT,
      (tx: DbTransaction) => findBomTree(tx, ['item-1']),
    ],
    [
      'findBomOperations',
      BOM_TREE_LIMIT,
      (tx: DbTransaction) => findBomOperations(tx, ['item-1']),
    ],
  ] as const)('%s caps the result at %s rows', async (_name, limit, run) => {
    const { calls, asTx } = recordedQuery([{ id: 'step-1' }]);

    const stepRows = await run(asTx);

    expect(stepRows).toEqual([{ id: 'step-1' }]);
    expect(calls.limit).toEqual([limit]);
  });

  it('gives the BOM tree a larger cap than the other steps', () => {
    expect(BOM_TREE_LIMIT).toBeGreaterThan(TRACE_STEP_LIMIT);
  });
});

describe('findItemsByCode', () => {
  it('returns [] for an unknown item code instead of throwing', async () => {
    const { asTx } = recordedQuery([]);

    expect(await findItemsByCode(asTx, 'VT-MISSING')).toEqual([]);
  });
});
