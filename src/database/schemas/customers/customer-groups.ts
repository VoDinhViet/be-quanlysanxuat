import { pgTable, varchar } from 'drizzle-orm/pg-core';
import { idColumn, timestampColumns } from '../_shared/columns.js';

export const customerGroups = pgTable('customer_groups', {
  ...idColumn,
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  description: varchar('description', { length: 500 }),
  ...timestampColumns,
});

export type CustomerGroupSelect = typeof customerGroups.$inferSelect;
