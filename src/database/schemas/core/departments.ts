import { boolean, pgTable, varchar } from 'drizzle-orm/pg-core';
import { idColumn, timestampColumns } from '../_shared/columns.js';

export const departments = pgTable('departments', {
  ...idColumn,
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  description: varchar('description', { length: 500 }),
  ...timestampColumns,
  isActive: boolean('is_active').notNull().default(true),
});

export type DepartmentSelect = typeof departments.$inferSelect;
