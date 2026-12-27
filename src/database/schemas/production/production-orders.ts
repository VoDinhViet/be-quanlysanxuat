import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { orders } from '../orders/orders.js';
import { users } from '../identity-access/users.js';
import { ncrs } from '../quality/ncrs.js';
import { files } from '../core/files.js';

export enum ProductionOrderStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  COMPLETED = 'COMPLETED',
}

export const productionOrderStatusEnum = pgEnum('production_order_status', [
  ProductionOrderStatus.PENDING,
  ProductionOrderStatus.APPROVED,
  ProductionOrderStatus.COMPLETED,
]);

export enum ProductionOrderSourceType {
  ORDER = 'ORDER',
  NCR = 'NCR',
}

export const productionOrderSourceTypeEnum = pgEnum(
  'production_order_source_type',
  [ProductionOrderSourceType.ORDER, ProductionOrderSourceType.NCR],
);

export enum ProductionOrderNcrAction {
  REWORK = 'REWORK',
  REMAKE = 'REMAKE',
}

export const productionOrderNcrActionEnum = pgEnum(
  'production_order_ncr_action',
  [ProductionOrderNcrAction.REWORK, ProductionOrderNcrAction.REMAKE],
);

export const productionOrders = pgTable(
  'production_orders',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).unique(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    sourceType: productionOrderSourceTypeEnum('source_type')
      .notNull()
      .default(ProductionOrderSourceType.ORDER),
    ncrId: uuid('ncr_id').references((): AnyPgColumn => ncrs.id, {
      onDelete: 'restrict',
    }),
    ncrAction: productionOrderNcrActionEnum('ncr_action'),
    status: productionOrderStatusEnum('status')
      .notNull()
      .default(ProductionOrderStatus.PENDING),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    signedFileId: uuid('signed_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    note: varchar('note', { length: 1000 }),
    allowedNgPercent: numeric('allowed_ng_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    }),
    allowedNgQuantity: numeric('allowed_ng_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_production_orders_approved_by').on(table.approvedBy),
    index('idx_production_orders_created_by').on(table.createdBy),
    index('idx_production_orders_signed_file_id').on(table.signedFileId),
    index('idx_production_orders_order_id').on(table.orderId),
    uniqueIndex('uq_production_orders_order_id_source_order')
      .on(table.orderId)
      .where(sql`source_type = 'ORDER'`),
    uniqueIndex('uq_production_orders_ncr_action')
      .on(table.ncrId, table.ncrAction)
      .where(sql`ncr_id IS NOT NULL`),
    check(
      'chk_production_orders_allowed_ng',
      sql`(allowed_ng_percent IS NULL OR allowed_ng_quantity IS NULL)
          AND (allowed_ng_percent IS NULL OR (allowed_ng_percent >= 0 AND allowed_ng_percent <= 100))
          AND (allowed_ng_quantity IS NULL OR allowed_ng_quantity >= 0)`,
    ),
    check(
      'chk_production_orders_source_ncr',
      sql`(source_type = 'NCR') = (ncr_id IS NOT NULL AND ncr_action IS NOT NULL)`,
    ),
    check(
      'chk_production_orders_status_fields',
      sql`(status = 'PENDING' AND approved_at IS NULL)
          OR (status = 'APPROVED' AND code IS NOT NULL AND approved_at IS NOT NULL)
          OR (status = 'COMPLETED' AND code IS NOT NULL AND approved_at IS NOT NULL)`,
    ),
  ],
);

export type ProductionOrderSelect = typeof productionOrders.$inferSelect;
