import { sql } from 'drizzle-orm';
import {
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from '../identity-access/users.js';
import { ncrs } from '../quality/ncrs.js';
import { productionJobOperationReports } from './production-job-operation-reports.js';
import { productionJobOperations } from './production-job-operations.js';

export enum OperationQuantitySource {
  WORKER_REPORT = 'WORKER_REPORT',
  OUTSOURCING_RECEIPT = 'OUTSOURCING_RECEIPT',
  SPECIAL_ACCEPTANCE = 'SPECIAL_ACCEPTANCE',
  REMAKE_RETURN = 'REMAKE_RETURN',
  OPENING_BALANCE = 'OPENING_BALANCE',
}

export const operationQuantitySourceEnum = pgEnum(
  'production_job_operation_quantity_source',
  [
    OperationQuantitySource.WORKER_REPORT,
    OperationQuantitySource.OUTSOURCING_RECEIPT,
    OperationQuantitySource.SPECIAL_ACCEPTANCE,
    OperationQuantitySource.REMAKE_RETURN,
    OperationQuantitySource.OPENING_BALANCE,
  ],
);

export const productionJobOperationQuantityLogs = pgTable(
  'production_job_operation_quantity_logs',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionJobOperationId: uuid('production_job_operation_id')
      .notNull()
      .references(() => productionJobOperations.id, { onDelete: 'cascade' }),
    completedQuantityDelta: numeric('completed_quantity_delta', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    rejectedQuantityDelta: numeric('rejected_quantity_delta', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    source: operationQuantitySourceEnum('source').notNull(),
    reportId: uuid('report_id').references(
      () => productionJobOperationReports.id,
      { onDelete: 'set null' },
    ),
    ncrId: uuid('ncr_id').references(() => ncrs.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_job_operation_quantity_logs_operation_id').on(
      table.productionJobOperationId,
    ),
    index('idx_production_job_operation_quantity_logs_report_id').on(
      table.reportId,
    ),
    index('idx_production_job_operation_quantity_logs_ncr_id').on(table.ncrId),
    index('idx_production_job_operation_quantity_logs_created_by').on(
      table.createdBy,
    ),
  ],
);
