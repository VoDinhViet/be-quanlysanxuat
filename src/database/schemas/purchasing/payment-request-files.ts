import { index, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { paymentRequests } from './payment-requests.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Ảnh/file đính kèm của yêu cầu thanh toán; thêm/bớt được ở mọi trạng thái trừ `CANCELLED`.
 *
 * Rules:
 * - `fileId` dùng `restrict`: chứng từ thanh toán, xoá `files` không được kéo theo mất dấu vết.
 * - Bỏ file khỏi phiếu chỉ xoá dòng nối, không xoá file trong kho lưu trữ.
 */
export const paymentRequestFiles = pgTable(
  'payment_request_files',
  {
    ...idColumn,
    paymentRequestId: uuid('payment_request_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
  },
  (table) => [
    uniqueIndex('uq_payment_request_files_request_file').on(
      table.paymentRequestId,
      table.fileId,
    ),
    index('idx_payment_request_files_file_id').on(table.fileId),
  ],
);

export type PaymentRequestFileSelect = typeof paymentRequestFiles.$inferSelect;
