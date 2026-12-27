import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';
import { productionOrders } from './production-orders.js';
import { users } from '../identity-access/users.js';

export enum ProductionJobStatus {
  PENDING = 'PENDING',
  IN_PROGRESS = 'IN_PROGRESS',
  SUSPENDED = 'SUSPENDED',
  WAITING_QC = 'WAITING_QC',
  WAITING_DELIVERY = 'WAITING_DELIVERY',
  COMPLETED = 'COMPLETED',
}

export const productionJobStatusEnum = pgEnum('production_job_status', [
  ProductionJobStatus.PENDING,
  ProductionJobStatus.IN_PROGRESS,
  ProductionJobStatus.SUSPENDED,
  ProductionJobStatus.WAITING_QC,
  ProductionJobStatus.WAITING_DELIVERY,
  ProductionJobStatus.COMPLETED,
]);

export const productionJobs = pgTable(
  'production_jobs',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    productionOrderId: uuid('production_order_id')
      .notNull()
      .references(() => productionOrders.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    itemRevision: varchar('item_revision', { length: 50 }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    ngPercent: numeric('ng_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    usesNgThreshold: boolean('uses_ng_threshold').notNull().default(false),
    requiresSupplyIssue: boolean('requires_supply_issue')
      .notNull()
      .default(false),
    status: productionJobStatusEnum('status')
      .notNull()
      .default(ProductionJobStatus.PENDING),
    startedBy: uuid('started_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at'),
    snapshotLoadedAt: timestamp('snapshot_loaded_at'),
    snapshotEditedAt: timestamp('snapshot_edited_at'),
    operationsApprovedBy: uuid('operations_approved_by').references(
      () => users.id,
      { onDelete: 'set null' },
    ),
    operationsApprovedAt: timestamp('operations_approved_at'),
    completedBy: uuid('completed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique('uq_production_jobs_order_item').on(
      table.productionOrderId,
      table.itemId,
    ),
    index('idx_production_jobs_item_id').on(table.itemId),
    index('idx_production_jobs_status').on(table.status),
    index('idx_production_jobs_started_by').on(table.startedBy),
    index('idx_production_jobs_operations_approved_by').on(
      table.operationsApprovedBy,
    ),
    index('idx_production_jobs_completed_by').on(table.completedBy),
    check('chk_production_jobs_quantity', sql`quantity > 0`),
    check('chk_production_jobs_ng_percent', sql`ng_percent BETWEEN 0 AND 100`),
    check(
      'chk_production_jobs_status_fields',
      sql`(status = 'PENDING' AND started_at IS NULL AND completed_at IS NULL)
          OR (status = 'COMPLETED' AND started_at IS NOT NULL AND completed_at IS NOT NULL)
          OR (status NOT IN ('PENDING', 'COMPLETED') AND started_at IS NOT NULL AND completed_at IS NULL)`,
    ),
  ],
);

export type ProductionJobSelect = typeof productionJobs.$inferSelect;
