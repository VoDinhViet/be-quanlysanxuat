import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import type { DbTransaction } from '../../database/database.type.js';
import {
  inventoryReceipts,
  paymentRequestItems,
  paymentRequests,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
  purchaseRequests,
  qualityInspections,
  supplierReturns,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { TRACE_STEP_LIMIT, TraceStep } from './traces.constant.js';
import {
  findInspections,
  findPaymentRequests,
  findPurchaseDownstream,
  findPurchaseOrderIdsByCode,
  findPurchaseOrders,
  findPurchaseOrdersOfRequests,
  findPurchaseRequestIdsByCode,
  findPurchaseRequests,
  findPurchaseRequestsOfJobs,
  findPurchaseRequestsOfOrders,
  findReceipts,
  findSupplierReturns,
} from './traces.purchase.query.js';
import type { TraceStepRow } from './traces.shared.query.js';

// Chỉ phần JS quanh câu SQL: thoát sớm khi danh sách id rỗng, chọn điều kiện where, gộp và loại
// trùng id, thứ tự nối các bước. Join, group by, string_agg, đếm dòng và lọc cần DB.

const renderSql = (query: SQL | undefined) =>
  new PgDialect().sqlToQuery(query as SQL);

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
  return { chain, calls };
}

// Giả `tx.select/selectDistinct`: kết quả chọn theo cột đầu tiên được select (khoá `field`)
function buildTx(
  field: 'id' | 'purchaseOrderId' | 'purchaseRequestId',
  resultByColumn: Map<unknown, unknown[]> = new Map(),
) {
  const select = vi.fn(
    (fields: Record<string, unknown>) =>
      chainable(resultByColumn.get(fields[field]) ?? []) as object,
  );
  const selectDistinct = vi.fn(
    (fields: Record<string, unknown>) =>
      chainable(resultByColumn.get(fields[field]) ?? []) as object,
  );
  return {
    select,
    selectDistinct,
    asTx: { select, selectDistinct } as unknown as DbTransaction,
  };
}

const stepRow = (code: string, id: string): TraceStepRow => ({
  id,
  step: TraceStep.RECEIPT,
  code,
  status: null,
  dueDate: null,
  quantity: null,
  parentCode: null,
  note: null,
});

describe('findPurchaseRequestsOfJobs', () => {
  const run = async (jobIds: string[], productionOrderIds: string[]) => {
    const { chain, calls } = recordedQuery([stepRow('DN-1', 'dn-1')]);
    const select = vi.fn(() => chain);
    const stepRows = await findPurchaseRequestsOfJobs(
      { select } as unknown as DbTransaction,
      jobIds,
      productionOrderIds,
    );
    return { stepRows, select, calls };
  };

  it('returns nothing and does not query when there is neither a job nor a production order', async () => {
    const { stepRows, select } = await run([], []);

    expect(stepRows).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it('matches by job only when there are no production orders', async () => {
    const { stepRows, calls } = await run(['job-1', 'job-2'], []);

    const rendered = renderSql(calls.where[0] as SQL);
    expect(stepRows).toHaveLength(1);
    expect(rendered.sql).toContain('"production_job_id" in ($1, $2)');
    expect(rendered.sql).not.toContain('production_order_id');
    expect(rendered.params).toEqual(['job-1', 'job-2']);
  });

  it('matches by production order only when there are no jobs', async () => {
    const { calls } = await run([], ['lsx-1']);

    const rendered = renderSql(calls.where[0] as SQL);
    expect(rendered.sql).toContain('"production_order_id" in ($1)');
    expect(rendered.sql).not.toContain('production_job_id');
    expect(rendered.params).toEqual(['lsx-1']);
  });

  it('matches a request that belongs to either a job or a production order', async () => {
    const { calls } = await run(['job-1'], ['lsx-1']);

    const rendered = renderSql(calls.where[0] as SQL);
    expect(rendered.sql).toMatch(
      /"production_job_id" in \(\$1\)\)? or .*"production_order_id" in \(\$2\)/,
    );
    expect(rendered.params).toEqual(['job-1', 'lsx-1']);
  });
});

describe('step limit', () => {
  it.each([
    [
      'findPurchaseRequests',
      (tx: DbTransaction) => findPurchaseRequests(tx, undefined),
    ],
    [
      'findPurchaseOrders',
      (tx: DbTransaction) => findPurchaseOrders(tx, undefined),
    ],
    ['findReceipts', (tx: DbTransaction) => findReceipts(tx, ['po-1'])],
    ['findInspections', (tx: DbTransaction) => findInspections(tx, ['po-1'])],
    [
      'findSupplierReturns',
      (tx: DbTransaction) => findSupplierReturns(tx, ['po-1']),
    ],
    [
      'findPaymentRequests',
      (tx: DbTransaction) => findPaymentRequests(tx, ['po-1']),
    ],
  ] as const)(
    '%s caps the result at TRACE_STEP_LIMIT rows',
    async (_name, run) => {
      const { chain, calls } = recordedQuery([stepRow('X-1', 'x-1')]);
      const select = vi.fn(() => chain);

      const stepRows = await run({
        select,
        selectDistinct: select,
      } as unknown as DbTransaction);

      expect(stepRows).toHaveLength(1);
      expect(calls.limit).toEqual([TRACE_STEP_LIMIT]);
    },
  );

  it('findPurchaseRequests and findPurchaseOrders use the given condition as is', async () => {
    const requestQuery = recordedQuery([]);
    const orderQuery = recordedQuery([]);
    const marker = {} as SQL;

    await findPurchaseRequests(
      { select: vi.fn(() => requestQuery.chain) } as unknown as DbTransaction,
      marker,
    );
    await findPurchaseOrders(
      { select: vi.fn(() => orderQuery.chain) } as unknown as DbTransaction,
      marker,
    );

    expect(requestQuery.calls.where[0]).toBe(marker);
    expect(orderQuery.calls.where[0]).toBe(marker);
  });
});

describe('empty id list guard', () => {
  it.each([
    ['findPurchaseOrdersOfRequests', findPurchaseOrdersOfRequests],
    ['findReceipts', findReceipts],
    ['findInspections', findInspections],
    ['findSupplierReturns', findSupplierReturns],
    ['findPaymentRequests', findPaymentRequests],
    ['findPurchaseRequestsOfOrders', findPurchaseRequestsOfOrders],
    ['findPurchaseDownstream', findPurchaseDownstream],
  ] as const)('%s returns [] without querying', async (_name, find) => {
    const { select, selectDistinct, asTx } = buildTx('id');

    expect(await find(asTx, [])).toEqual([]);
    expect(select).not.toHaveBeenCalled();
    expect(selectDistinct).not.toHaveBeenCalled();
  });
});

describe('findPurchaseRequestsOfOrders', () => {
  it('returns [] and skips the request query when the orders have no request line', async () => {
    const { select, selectDistinct, asTx } = buildTx('purchaseRequestId');

    const stepRows = await findPurchaseRequestsOfOrders(asTx, ['po-1']);

    expect(stepRows).toEqual([]);
    expect(selectDistinct).toHaveBeenCalledTimes(1);
    expect(select).not.toHaveBeenCalled();
  });

  it('loads the requests found through the order lines', async () => {
    const requestSteps = [stepRow('DN-1', 'dn-1')];
    const { select, asTx } = buildTx(
      'purchaseRequestId',
      new Map([
        [
          purchaseRequestItems.purchaseRequestId,
          [{ purchaseRequestId: 'dn-1' }, { purchaseRequestId: 'dn-2' }],
        ],
      ]),
    );
    const requestQuery = recordedQuery(requestSteps);
    select.mockReturnValue(requestQuery.chain as object);

    const stepRows = await findPurchaseRequestsOfOrders(asTx, ['po-1']);

    const rendered = renderSql(requestQuery.calls.where[0] as SQL);
    expect(stepRows).toBe(requestSteps);
    expect(rendered.sql).toContain('"purchase_requests"."id" in ($1, $2)');
    expect(rendered.params).toEqual(['dn-1', 'dn-2']);
  });
});

describe('findPurchaseDownstream', () => {
  it('concatenates receipts, IQC, supplier returns and payment requests in that order', async () => {
    const { asTx } = buildTx(
      'id',
      new Map<unknown, unknown[]>([
        [inventoryReceipts.id, [stepRow('RC-1', 'rc-1')]],
        [qualityInspections.id, [stepRow('IQC-1', 'iqc-1')]],
        [supplierReturns.id, [stepRow('RET-1', 'ret-1')]],
        [
          paymentRequests.id,
          [stepRow('PAY-1', 'pay-1'), stepRow('PAY-2', 'pay-2')],
        ],
      ]),
    );

    const stepRows = await findPurchaseDownstream(asTx, ['po-1']);

    expect(stepRows.map((stepRow) => stepRow.code)).toEqual([
      'RC-1',
      'IQC-1',
      'RET-1',
      'PAY-1',
      'PAY-2',
    ]);
  });

  it('skips the kinds that have no document instead of failing', async () => {
    const { asTx } = buildTx(
      'id',
      new Map([[paymentRequests.id, [stepRow('PAY-1', 'pay-1')]]]),
    );

    const stepRows = await findPurchaseDownstream(asTx, ['po-1']);

    expect(stepRows.map((stepRow) => stepRow.code)).toEqual(['PAY-1']);
  });
});

describe('findPurchaseRequestIdsByCode', () => {
  it('returns the ids of every request that has the code', async () => {
    const { asTx } = buildTx(
      'id',
      new Map([[purchaseRequests.id, [{ id: 'dn-1' }, { id: 'dn-2' }]]]),
    );

    expect(await findPurchaseRequestIdsByCode(asTx, 'DN-1')).toEqual([
      'dn-1',
      'dn-2',
    ]);
  });

  it('returns [] when no request has the code', async () => {
    const { asTx } = buildTx('id');

    expect(await findPurchaseRequestIdsByCode(asTx, 'DN-X')).toEqual([]);
  });
});

describe('findPurchaseOrderIdsByCode', () => {
  const sources = (matches: {
    byOrder?: (string | null)[];
    byReceipt?: (string | null)[];
    byInspection?: (string | null)[];
    byReturn?: (string | null)[];
    byPayment?: (string | null)[];
  }) =>
    new Map<unknown, unknown[]>([
      [
        purchaseOrders.id,
        (matches.byOrder ?? []).map((purchaseOrderId) => ({ purchaseOrderId })),
      ],
      [
        purchaseOrderItems.purchaseOrderId,
        (matches.byReceipt ?? []).map((purchaseOrderId) => ({
          purchaseOrderId,
        })),
      ],
      [
        qualityInspections.purchaseOrderId,
        (matches.byInspection ?? []).map((purchaseOrderId) => ({
          purchaseOrderId,
        })),
      ],
      [
        supplierReturns.purchaseOrderId,
        (matches.byReturn ?? []).map((purchaseOrderId) => ({
          purchaseOrderId,
        })),
      ],
      [
        paymentRequestItems.purchaseOrderId,
        (matches.byPayment ?? []).map((purchaseOrderId) => ({
          purchaseOrderId,
        })),
      ],
    ]);

  it('looks the code up as a purchase order, receipt, IQC, supplier return and payment request', async () => {
    const { select, selectDistinct, asTx } = buildTx(
      'purchaseOrderId',
      sources({ byOrder: ['po-1'] }),
    );

    await findPurchaseOrderIdsByCode(asTx, 'PO-1');

    expect(select).toHaveBeenCalledTimes(3);
    expect(selectDistinct).toHaveBeenCalledTimes(2);
  });

  it('collects ids from every source in the order order, receipt, IQC, return, payment', async () => {
    const { asTx } = buildTx(
      'purchaseOrderId',
      sources({
        byOrder: ['po-1'],
        byReceipt: ['po-2'],
        byInspection: ['po-3'],
        byReturn: ['po-4'],
        byPayment: ['po-5'],
      }),
    );

    expect(await findPurchaseOrderIdsByCode(asTx, 'X')).toEqual([
      'po-1',
      'po-2',
      'po-3',
      'po-4',
      'po-5',
    ]);
  });

  it('lists a purchase order once even when several documents point to it', async () => {
    const { asTx } = buildTx(
      'purchaseOrderId',
      sources({
        byOrder: ['po-1'],
        byReceipt: ['po-1', 'po-2'],
        byPayment: ['po-2'],
      }),
    );

    expect(await findPurchaseOrderIdsByCode(asTx, 'X')).toEqual([
      'po-1',
      'po-2',
    ]);
  });

  it('keeps every purchase order of a receipt that merges several orders', async () => {
    const { asTx } = buildTx(
      'purchaseOrderId',
      sources({ byReceipt: ['po-1', 'po-2', 'po-3'] }),
    );

    expect(await findPurchaseOrderIdsByCode(asTx, 'RC-1')).toEqual([
      'po-1',
      'po-2',
      'po-3',
    ]);
  });

  it('drops a document that has no purchase order (null id)', async () => {
    const { asTx } = buildTx(
      'purchaseOrderId',
      sources({ byInspection: [null], byReturn: ['po-1', null] }),
    );

    expect(await findPurchaseOrderIdsByCode(asTx, 'X')).toEqual(['po-1']);
  });

  it('returns [] when nothing has the code', async () => {
    const { asTx } = buildTx('purchaseOrderId', sources({}));

    expect(await findPurchaseOrderIdsByCode(asTx, 'KHONG-CO')).toEqual([]);
  });
});
