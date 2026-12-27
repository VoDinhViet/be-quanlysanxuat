import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { productionOrders } from './production-orders.js';
import { users } from '../identity-access/users.js';

export enum ProductionOrderLogAction {
  CREATED = 'CREATED',
  QUANTITY_UPDATED = 'QUANTITY_UPDATED',
  APPROVED = 'APPROVED',
  NOTE_UPDATED = 'NOTE_UPDATED',
  SIGNED_FILE_UPDATED = 'SIGNED_FILE_UPDATED',
  COMPLETED = 'COMPLETED',
  NG_ALLOWANCE_UPDATED = 'NG_ALLOWANCE_UPDATED',
}

export const productionOrderLogActionEnum = pgEnum(
  'production_order_log_action',
  [
    ProductionOrderLogAction.CREATED,
    ProductionOrderLogAction.QUANTITY_UPDATED,
    ProductionOrderLogAction.APPROVED,
    ProductionOrderLogAction.NOTE_UPDATED,
    ProductionOrderLogAction.SIGNED_FILE_UPDATED,
    ProductionOrderLogAction.COMPLETED,
    ProductionOrderLogAction.NG_ALLOWANCE_UPDATED,
  ],
);

export const productionOrderLogs = pgTable(
  'production_order_logs',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionOrderId: uuid('production_order_id')
      .notNull()
      .references(() => productionOrders.id, { onDelete: 'cascade' }),
    action: productionOrderLogActionEnum('action').notNull(),
    content: varchar('content', { length: 1000 }).notNull(),
    performedBy: uuid('performed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_order_logs_production_order_id').on(
      table.productionOrderId,
    ),
    index('idx_production_order_logs_performed_by').on(table.performedBy),
  ],
);

export type ProductionOrderLogSelect = typeof productionOrderLogs.$inferSelect;
