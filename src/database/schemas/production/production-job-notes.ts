import { index, pgTable, uuid, varchar } from 'drizzle-orm/pg-core';

import { productionJobs } from './production-jobs.js';
import { users } from '../identity-access/users.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Ghi chú tự do của một Job — người dùng chủ động viết (vd trao đổi yêu cầu khách hàng, ưu tiên
 * xưởng), khác `production_job_logs` là log thao tác tự động. Append-only: chỉ `POST`/`GET`, không
 * có route sửa/xoá. Xem `docs/CODEMAPS/production.md`.
 */
export const productionJobNotes = pgTable(
  'production_job_notes',
  {
    ...idColumn,
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    content: varchar('content', { length: 1000 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_production_job_notes_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_notes_created_by').on(table.createdBy),
  ],
);

export type ProductionJobNoteSelect = typeof productionJobNotes.$inferSelect;
