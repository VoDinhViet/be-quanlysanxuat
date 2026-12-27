import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { outsourcingOrders } from './outsourcing-orders.js';
import { items } from '../items/items.js';
import { operations } from '../core/operations.js';
import { productionJobBomItems } from '../production/production-job-bom-items.js';
import { productionJobOperations } from '../production/production-job-operations.js';
import { productionJobs } from '../production/production-jobs.js';
import { units } from '../units/units.js';

export const outsourcingOrderItems = pgTable(
  'outsourcing_order_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    outsourcingOrderId: uuid('outsourcing_order_id')
      .notNull()
      .references(() => outsourcingOrders.id, { onDelete: 'cascade' }),
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'set null' },
    ),
    productionJobOperationId: uuid('production_job_operation_id').references(
      () => productionJobOperations.id,
      { onDelete: 'set null' },
    ),
    operationId: uuid('operation_id').references(() => operations.id, {
      onDelete: 'set null',
    }),
    operationCode: varchar('operation_code', { length: 50 }).notNull(),
    operationName: varchar('operation_name', { length: 255 }).notNull(),
    productionJobBomItemId: uuid('production_job_bom_item_id').references(
      () => productionJobBomItems.id,
      { onDelete: 'set null' },
    ),
    itemCode: varchar('item_code', { length: 50 }).notNull(),
    itemName: varchar('item_name', { length: 255 }).notNull(),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'set null',
    }),
    unitId: uuid('unit_id').references(() => units.id, {
      onDelete: 'restrict',
    }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    weight: numeric('weight', { precision: 18, scale: 4, mode: 'number' }),
    area: numeric('area', { precision: 18, scale: 4, mode: 'number' }),
    note: varchar('note', { length: 500 }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_outsourcing_order_items_outsourcing_order_id').on(
      table.outsourcingOrderId,
    ),
    index('idx_outsourcing_order_items_item_id').on(table.itemId),
    index('idx_outsourcing_order_items_production_job_bom_item_id').on(
      table.productionJobBomItemId,
    ),
    index('idx_outsourcing_order_items_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_outsourcing_order_items_production_job_operation_id').on(
      table.productionJobOperationId,
    ),
    index('idx_outsourcing_order_items_operation_id').on(table.operationId),
    index('idx_outsourcing_order_items_unit_id').on(table.unitId),
    check('chk_outsourcing_order_items_quantity_positive', sql`quantity > 0`),
    check(
      'chk_outsourcing_order_items_weight',
      sql`weight IS NULL OR weight >= 0`,
    ),
    check('chk_outsourcing_order_items_area', sql`area IS NULL OR area >= 0`),
  ],
);

export type OutsourcingOrderItemSelect =
  typeof outsourcingOrderItems.$inferSelect;
