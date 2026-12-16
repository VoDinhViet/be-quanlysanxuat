import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { ncrs } from './ncrs.js';

/**
 * Ảnh/file đính kèm của NCR; thêm/bớt được ở mọi trạng thái trừ `CLOSED` — NCR không duyệt vẫn bổ
 * sung bằng chứng để gửi duyệt lại.
 *
 * Rules:
 * - `fileId` dùng `restrict`: bằng chứng chất lượng, xoá `files` không được kéo theo mất dấu vết.
 * - Bỏ file khỏi phiếu chỉ xoá dòng nối, không xoá file trong kho lưu trữ.
 */
export const ncrFiles = pgTable(
  'ncr_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ncrId: uuid('ncr_id')
      .notNull()
      .references(() => ncrs.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_ncr_files_ncr_file').on(table.ncrId, table.fileId),
    index('idx_ncr_files_file_id').on(table.fileId),
  ],
);

export type NcrFileSelect = typeof ncrFiles.$inferSelect;
