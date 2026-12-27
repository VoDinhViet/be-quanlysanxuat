import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { operationTypeEnum, operations } from '../core/operations.js';
import { users } from '../identity-access/users.js';
import { productOperations } from '../items/product-operations.js';
import { productionJobBomItems } from './production-job-bom-items.js';
import { productionJobs } from './production-jobs.js';

export const productionJobOperations = pgTable(
  'production_job_operations',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    productionJobBomItemId: uuid('production_job_bom_item_id')
      .notNull()
      .references(() => productionJobBomItems.id, { onDelete: 'cascade' }),
    operationId: uuid('operation_id').references(() => operations.id, {
      onDelete: 'set null',
    }),
    productOperationId: uuid('product_operation_id').references(
      () => productOperations.id,
      { onDelete: 'set null' },
    ),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    type: operationTypeEnum('type').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    successorId: uuid('successor_id').references(
      (): AnyPgColumn => productionJobOperations.id,
      { onDelete: 'set null' },
    ),
    note: varchar('note', { length: 1000 }),
    completedQuantity: numeric('completed_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    rejectedQuantity: numeric('rejected_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    completedDate: date('completed_date', { mode: 'date' }),
    lastReportedAt: timestamp('last_reported_at'),
    manualClosedAt: timestamp('manual_closed_at'),
    manualClosedBy: uuid('manual_closed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    manualCloseReason: varchar('manual_close_reason', { length: 500 }),
    dueDate: date('due_date', { mode: 'date' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_production_job_operations_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_operations_production_job_bom_item_id').on(
      table.productionJobBomItemId,
    ),
    index('idx_production_job_operations_operation_id').on(table.operationId),
    index('idx_production_job_operations_product_operation_id').on(
      table.productOperationId,
    ),
    index('idx_production_job_operations_successor_id').on(table.successorId),
    index('idx_production_job_operations_manual_closed_by').on(
      table.manualClosedBy,
    ),
    check(
      'chk_production_job_operations_completed_quantity_non_negative',
      sql`completed_quantity >= 0`,
    ),
    check(
      'chk_production_job_operations_rejected_quantity_non_negative',
      sql`rejected_quantity >= 0`,
    ),
  ],
);

export type ProductionJobOperationSelect =
  typeof productionJobOperations.$inferSelect;
