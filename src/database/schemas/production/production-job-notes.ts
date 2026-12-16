import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { productionJobs } from './production-jobs.js';
import { users } from '../identity-access/users.js';

/**
 * Ghi chú tự do của một Job — người dùng chủ động viết (vd trao đổi yêu cầu khách hàng, ưu tiên
 * xưởng), khác `production_job_logs` là log thao tác tự động. Append-only: chỉ `POST`/`GET`, không
 * có route sửa/xoá. Xem `docs/CODEMAPS/production.md`.
 */
export const productionJobNotes = pgTable(
  'production_job_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    content: varchar('content', { length: 1000 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_job_notes_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_notes_created_by').on(table.createdBy),
  ],
);

export type ProductionJobNoteSelect = typeof productionJobNotes.$inferSelect;
