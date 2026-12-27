import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { suppliedByPartyEnum } from '../items/bom-lines.js';
import { items } from '../items/items.js';
import { productionJobOperations } from './production-job-operations.js';
import { productionJobs } from './production-jobs.js';

export enum ProductionJobBomItemType {
  FG = 'FG',
  PRODUCT = 'PRODUCT',
  COMPONENT = 'COMPONENT',
  SUPPLY = 'SUPPLY',
}

export const productionJobBomItemTypeEnum = pgEnum(
  'production_job_bom_item_type',
  [
    ProductionJobBomItemType.FG,
    ProductionJobBomItemType.COMPONENT,
    ProductionJobBomItemType.SUPPLY,
    ProductionJobBomItemType.PRODUCT,
  ],
);

export const productionJobBomItems = pgTable(
  'production_job_bom_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references(
      (): AnyPgColumn => productionJobBomItems.id,
      { onDelete: 'cascade' },
    ),
    itemType: productionJobBomItemTypeEnum('item_type').notNull(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    revision: varchar('revision', { length: 50 }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    plannedQuantity: numeric('planned_quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    level: integer('level').notNull().default(1),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'set null',
    }),
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    productionJobOperationId: uuid('production_job_operation_id').references(
      (): AnyPgColumn => productionJobOperations.id,
      {
        name: 'fk_production_job_bom_items_production_job_operation_id',
        onDelete: 'set null',
      },
    ),
    suppliedBy: suppliedByPartyEnum('supplied_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_job_bom_items_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_bom_items_parent_id').on(table.parentId),
    index('idx_production_job_bom_items_item_id').on(table.itemId),
    index('idx_production_job_bom_items_image_file_id').on(table.imageFileId),
    index('idx_production_job_bom_items_production_job_operation_id').on(
      table.productionJobOperationId,
    ),
    check('chk_production_job_bom_items_quantity_positive', sql`quantity > 0`),
    uniqueIndex('uq_production_job_bom_items_final_assembly')
      .on(table.productionJobId)
      .where(sql`item_type = 'FG'`),
  ],
);

export type ProductionJobBomItemSelect =
  typeof productionJobBomItems.$inferSelect;
