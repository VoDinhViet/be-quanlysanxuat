import { vi } from 'vitest';

import type { DbTransaction } from '../../database/database.type.js';
import { TRACE_STEP_LIMIT } from './traces.constant.js';
import {
  findJobInspections,
  findJobs,
  findOrderByCode,
  findOutsourcingOrdersOfJobs,
  findProductionOrders,
  findUnfinishedOperations,
} from './traces.order.query.js';

// Chỉ phần JS quanh câu SQL: thoát sớm khi danh sách id rỗng và giới hạn số dòng. Join, lọc job
// chưa xong, LATE/OPEN theo hạn và gộp gia công ngoài theo job cần DB.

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
  const select = vi.fn(() => chain);
  return { calls, select, asTx: { select } as unknown as DbTransaction };
}

describe('empty id list guard', () => {
  it.each([
    ['findProductionOrders', findProductionOrders],
    ['findJobs', findJobs],
    ['findJobInspections', findJobInspections],
    ['findUnfinishedOperations', findUnfinishedOperations],
    ['findOutsourcingOrdersOfJobs', findOutsourcingOrdersOfJobs],
  ] as const)('%s returns [] without querying', async (_name, find) => {
    const { select, asTx } = recordedQuery([{ id: 'unused' }]);

    expect(await find(asTx, [])).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });
});

describe('row limits', () => {
  it.each([
    ['findProductionOrders', findProductionOrders],
    ['findJobs', findJobs],
    ['findJobInspections', findJobInspections],
    ['findUnfinishedOperations', findUnfinishedOperations],
    ['findOutsourcingOrdersOfJobs', findOutsourcingOrdersOfJobs],
  ] as const)('%s caps the result at TRACE_STEP_LIMIT', async (_name, find) => {
    const { calls, asTx } = recordedQuery([{ id: 'step-1' }]);

    const stepRows = await find(asTx, ['id-1']);

    expect(stepRows).toEqual([{ id: 'step-1' }]);
    expect(calls.limit).toEqual([TRACE_STEP_LIMIT]);
  });
});

describe('findOrderByCode', () => {
  it('looks up a single order and returns its step as is', async () => {
    const { calls, asTx } = recordedQuery([{ id: 'so-1', code: 'SO-1' }]);

    const stepRows = await findOrderByCode(asTx, 'SO-1');

    expect(stepRows).toEqual([{ id: 'so-1', code: 'SO-1' }]);
    expect(calls.limit).toEqual([1]);
  });

  it('returns [] for an unknown code instead of throwing', async () => {
    const { asTx } = recordedQuery([]);

    expect(await findOrderByCode(asTx, 'SO-MISSING')).toEqual([]);
  });
});
