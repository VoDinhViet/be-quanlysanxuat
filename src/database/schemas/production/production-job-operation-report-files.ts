import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { productionJobOperationReports } from './production-job-operation-reports.js';

export const productionJobOperationReportFiles = pgTable(
  'production_job_operation_report_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => productionJobOperationReports.id, {
        onDelete: 'cascade',
      }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_job_operation_report_files_report_id').on(
      table.reportId,
    ),
    index('idx_production_job_operation_report_files_file_id').on(table.fileId),
  ],
);

export type ProductionJobOperationReportFileSelect =
  typeof productionJobOperationReportFiles.$inferSelect;
