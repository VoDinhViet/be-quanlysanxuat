import { index, pgTable, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { productionJobOperationReports } from './production-job-operation-reports.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Ảnh đính kèm của một lần báo cáo (`production_job_operation_reports`), nhiều ảnh mỗi lần.
 * `fileId` dùng `restrict` (không `cascade`): ảnh là bằng chứng đã báo cáo, xoá `files` không được
 * kéo theo mất dấu vết.
 */
export const productionJobOperationReportFiles = pgTable(
  'production_job_operation_report_files',
  {
    ...idColumn,
    reportId: uuid('report_id')
      .notNull()
      .references(() => productionJobOperationReports.id, {
        onDelete: 'cascade',
      }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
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
