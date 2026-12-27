import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { productionJobs } from './production-jobs.js';
import { users } from '../identity-access/users.js';

export const productionJobNotes = pgTable(
  'production_job_notes',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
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
