import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { productionJobs } from './production-jobs.js';
import { users } from '../identity-access/users.js';

export enum ProductionJobLogAction {
  CREATED = 'CREATED',
  STARTED = 'STARTED',
  WAITING_QC = 'WAITING_QC',
  WAITING_DELIVERY = 'WAITING_DELIVERY',
  COMPLETED = 'COMPLETED',
  ITEMS_EDITED = 'ITEMS_EDITED',
  OPERATION_CLOSED = 'OPERATION_CLOSED',
  OPERATION_REOPENED = 'OPERATION_REOPENED',
  SUSPENDED = 'SUSPENDED',
  RESUMED = 'RESUMED',
}

export const productionJobLogActionEnum = pgEnum('production_job_log_action', [
  ProductionJobLogAction.CREATED,
  ProductionJobLogAction.STARTED,
  ProductionJobLogAction.WAITING_QC,
  ProductionJobLogAction.WAITING_DELIVERY,
  ProductionJobLogAction.COMPLETED,
  ProductionJobLogAction.ITEMS_EDITED,
  ProductionJobLogAction.OPERATION_CLOSED,
  ProductionJobLogAction.OPERATION_REOPENED,
  ProductionJobLogAction.SUSPENDED,
  ProductionJobLogAction.RESUMED,
]);

export const productionJobLogs = pgTable(
  'production_job_logs',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    action: productionJobLogActionEnum('action').notNull(),
    content: varchar('content', { length: 1000 }).notNull(),
    performedBy: uuid('performed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_job_logs_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_logs_performed_by').on(table.performedBy),
  ],
);

export type ProductionJobLogSelect = typeof productionJobLogs.$inferSelect;
