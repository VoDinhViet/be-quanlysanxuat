import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import type { DbTransaction } from '../../database/database.type.js';
import { TRACE_STEP_LIMIT } from './traces.constant.js';
import {
  findOpenOutsourcingOrders,
  findOrdersWaitingOnPurchaseOrders,
  findPendingSupplierReturns,
  findRecentFailedInspections,
  findSuppliersByKeyword,
  openPurchaseOrdersOf,
} from './traces.supplier.query.js';

// Chỉ phần JS quanh câu SQL: thoát sớm khi rỗng, thoát ký tự LIKE, giới hạn số dòng. Lọc đơn mua
// còn mở, IQC không đạt trong 90 ngày, phiếu trả nháp, đơn bán chưa đóng và các join cần DB.

const renderSql = (query: SQL) => new PgDialect().sqlToQuery(query);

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

describe('findSuppliersByKeyword', () => {
  const searchPatternOf = async (keyword: string) => {
    const { calls, asTx } = recordedQuery([]);
    await findSuppliersByKeyword(asTx, keyword);
    return renderSql(calls.where[0] as SQL).params;
  };

  it('matches the exact code and a case-insensitive partial name', async () => {
    const { calls, asTx } = recordedQuery([]);

    await findSuppliersByKeyword(asTx, 'abc');

    const rendered = renderSql(calls.where[0] as SQL);
    expect(rendered.sql).toContain('"suppliers"."code" = $1');
    expect(rendered.sql).toContain('"suppliers"."name" ilike $2');
    expect(rendered.sql).toContain('"suppliers"."deleted_at" is null');
    expect(rendered.params).toEqual(['abc', '%abc%']);
  });

  it.each([
    ['100%', '%100\\%%'],
    ['a_b', '%a\\_b%'],
    ['a\\b', '%a\\\\b%'],
    ['%_\\', '%\\%\\_\\\\%'],
  ])(
    'escapes the LIKE wildcards of "%s" so they match literally',
    async (keyword, expectedPattern) => {
      expect(await searchPatternOf(keyword)).toEqual([
        keyword,
        expectedPattern,
      ]);
    },
  );

  it('keeps the raw keyword for the exact code match, only the name pattern is escaped', async () => {
    const [codeParam, namePattern] = await searchPatternOf('50%');

    expect(codeParam).toBe('50%');
    expect(namePattern).toBe('%50\\%%');
  });

  it('returns at most 3 suppliers and passes the rows through', async () => {
    const { calls, asTx } = recordedQuery([{ id: 'sup-1' }]);

    const stepRows = await findSuppliersByKeyword(asTx, 'abc');

    expect(stepRows).toEqual([{ id: 'sup-1' }]);
    expect(calls.limit).toEqual([3]);
  });

  it('returns [] when no supplier matches', async () => {
    const { asTx } = recordedQuery([]);

    expect(await findSuppliersByKeyword(asTx, 'khong-co')).toEqual([]);
  });
});

describe('openPurchaseOrdersOf', () => {
  it('scopes the open-order condition to the given suppliers', () => {
    const rendered = renderSql(openPurchaseOrdersOf(['sup-1', 'sup-2']) as SQL);

    expect(rendered.sql).toContain(
      '"purchase_orders"."supplier_id" in ($1, $2)',
    );
    expect(rendered.params).toEqual(expect.arrayContaining(['sup-1', 'sup-2']));
  });
});

describe('findOrdersWaitingOnPurchaseOrders', () => {
  it('returns [] without querying when there is no purchase order', async () => {
    const { select, asTx } = recordedQuery([{ id: 'unused' }]);

    expect(await findOrdersWaitingOnPurchaseOrders(asTx, [])).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });
});

describe('row limits', () => {
  it.each([
    ['findRecentFailedInspections', findRecentFailedInspections],
    ['findPendingSupplierReturns', findPendingSupplierReturns],
    ['findOpenOutsourcingOrders', findOpenOutsourcingOrders],
  ] as const)('%s caps the result at TRACE_STEP_LIMIT', async (_name, find) => {
    const { calls, asTx } = recordedQuery([{ id: 'step-1' }]);

    const stepRows = await find(asTx, ['sup-1']);

    expect(stepRows).toEqual([{ id: 'step-1' }]);
    expect(calls.limit).toEqual([TRACE_STEP_LIMIT]);
  });

  it('findOrdersWaitingOnPurchaseOrders caps the result at TRACE_STEP_LIMIT', async () => {
    const { calls, asTx } = recordedQuery([{ id: 'so-1' }]);

    await findOrdersWaitingOnPurchaseOrders(asTx, ['po-1']);

    expect(calls.limit).toEqual([TRACE_STEP_LIMIT]);
  });
});
