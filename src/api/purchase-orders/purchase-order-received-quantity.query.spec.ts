import { drizzle } from 'drizzle-orm/postgres-js';
import { vi } from 'vitest';

import type { Database } from '../../database/database.type.js';
import { InventoryDocumentStatus } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  getReceivedQuantityByPurchaseOrderItemId,
  orderReceivedQuantitySubquery,
  receivedQuantitySubquery,
  receivedReceiptLines,
} from './purchase-order-received-quantity.query.js';

const queryBuilder = drizzle.mock() as unknown as Database;

describe('purchase-order-received-quantity.query', () => {
  it('counts only receipts in the given statuses and deducts posted returns of the same receipt line', () => {
    const receivedLines = receivedReceiptLines(queryBuilder, [
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.POSTED,
    ]);

    const query = queryBuilder.select().from(receivedLines).toSQL();

    expect(query.sql).toContain(
      '"supplier_returns"."inventory_receipt_item_id" = "inventory_receipt_items"."id"',
    );
    expect(query.sql).toContain('greatest(');
    expect(query.params).toEqual([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.POSTED,
    ]);
  });

  it.each([
    ['purchase order', orderReceivedQuantitySubquery],
    ['purchase request item', receivedQuantitySubquery],
  ])('counts only posted receipts per %s', (_label, buildSubquery) => {
    const query = queryBuilder
      .select()
      .from(buildSubquery(queryBuilder))
      .toSQL();

    expect(new Set(query.params)).toEqual(
      new Set([InventoryDocumentStatus.POSTED]),
    );
  });

  it('reads nothing when there is no purchase order line', async () => {
    const select = vi.fn();

    const receivedByLine = await getReceivedQuantityByPurchaseOrderItemId(
      { select } as unknown as Database,
      {
        purchaseOrderItemIds: [],
        statuses: [InventoryDocumentStatus.POSTED],
      },
    );

    expect(receivedByLine.size).toBe(0);
    expect(select).not.toHaveBeenCalled();
  });

  it('returns the received quantity of each purchase order line', async () => {
    const select = vi
      .fn()
      .mockReturnValueOnce(chainable([]))
      .mockReturnValueOnce(chainable({}))
      .mockReturnValueOnce(
        chainable([
          { purchaseOrderItemId: 'line-1', quantity: 70 },
          { purchaseOrderItemId: 'line-2', quantity: 50 },
        ]),
      );

    const receivedByLine = await getReceivedQuantityByPurchaseOrderItemId(
      { select } as unknown as Database,
      {
        purchaseOrderItemIds: ['line-1', 'line-2'],
        statuses: [InventoryDocumentStatus.POSTED],
      },
    );

    expect([...receivedByLine]).toEqual([
      ['line-1', 70],
      ['line-2', 50],
    ]);
  });
});
