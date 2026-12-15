import { index, pgTable, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { supplierReturns } from './supplier-returns.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * File đính kèm lúc xác nhận xuất trả (`post`) của một phiếu trả NCC — nhiều file/phiếu, cùng khuôn
 * `production_job_operation_report_files` (không có cột `kind`, chỉ một mục đích). `fileId` dùng
 * `restrict` (không `cascade`): file là bằng chứng đã xuất trả, xoá `files` không được kéo theo
 * mất dấu vết.
 */
export const supplierReturnFiles = pgTable(
  'supplier_return_files',
  {
    ...idColumn,
    supplierReturnId: uuid('supplier_return_id')
      .notNull()
      .references(() => supplierReturns.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_supplier_return_files_supplier_return_id').on(
      table.supplierReturnId,
    ),
    index('idx_supplier_return_files_file_id').on(table.fileId),
  ],
);

export type SupplierReturnFileSelect = typeof supplierReturnFiles.$inferSelect;
