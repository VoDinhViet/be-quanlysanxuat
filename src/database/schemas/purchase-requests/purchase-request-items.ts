import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';
import { users } from '../identity-access/users.js';
import { purchaseRequests } from './purchase-requests.js';

/**
 * Một dòng vật tư của đề xuất mua hàng — luôn `type = SUPPLY`, sửa/xoá qua
 * `PATCH`/`DELETE /purchase-requests/:purchaseRequestId/items/:id`, xem
 * `docs/CODEMAPS/purchasing.md`. Ba cột `cancelled*` là "Không mua": ghi bởi
 * `PATCH .../items/:id/purchasable` và khi lưu trữ đề xuất; sổ mua hàng, báo giá và PR treo đều
 * bỏ dòng có `cancelled_at`.
 */
export const purchaseRequestItems = pgTable(
  'purchase_request_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseRequestId: uuid('purchase_request_id')
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    // Phần nhu cầu đã được tồn kho đáp ứng, chốt lúc start Job (`min(max(khả dụng, 0), requiredQty)`)
    // — không đổi khi người dùng sửa `quantity`. Dòng tạo tay: 0.
    fromStockQty: numeric('from_stock_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    note: varchar('note', { length: 500 }),
    cancelledBy: uuid('cancelled_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at'),
    cancellationReason: varchar('cancellation_reason', { length: 500 }),
  },
  (table) => [
    index('idx_purchase_request_items_purchase_request_id').on(
      table.purchaseRequestId,
    ),
    index('idx_purchase_request_items_item_id').on(table.itemId),
    index('idx_purchase_request_items_cancelled_by').on(table.cancelledBy),
    check('chk_purchase_request_items_quantity_positive', sql`quantity > 0`),
  ],
);

export type PurchaseRequestItemSelect =
  typeof purchaseRequestItems.$inferSelect;
