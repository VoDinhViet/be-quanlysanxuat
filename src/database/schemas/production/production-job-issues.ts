import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { items } from '../items/items.js';
import { productionJobItems } from './production-job-items.js';
import { productionJobs } from './production-jobs.js';
import { productionJobUnits } from './production-job-units.js';

export const productionJobIssues = pgTable(
  'production_job_issues',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'set null',
    }),
    productionJobItemId: uuid('production_job_item_id')
      .notNull()
      .references(() => productionJobItems.id, { onDelete: 'restrict' }),
    productionJobUnitId: uuid('production_job_unit_id')
      .notNull()
      .references(() => productionJobUnits.id, { onDelete: 'restrict' }),
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    unitQty: numeric('unit_qty', { precision: 18, scale: 6, mode: 'number' }),
    requiredQty: numeric('required_qty', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique('uq_production_job_issues_job_item').on(
      table.productionJobId,
      table.itemId,
    ),
    index('idx_production_job_issues_item_id').on(table.itemId),
    index('idx_production_job_issues_production_job_item_id').on(
      table.productionJobItemId,
    ),
    index('idx_production_job_issues_production_job_unit_id').on(
      table.productionJobUnitId,
    ),
    index('idx_production_job_issues_image_file_id').on(table.imageFileId),
    check(
      'chk_production_job_issues_qty',
      sql`(unit_qty IS NULL OR unit_qty > 0) AND required_qty > 0`,
    ),
  ],
);

export type ProductionJobIssueSelect = typeof productionJobIssues.$inferSelect;
