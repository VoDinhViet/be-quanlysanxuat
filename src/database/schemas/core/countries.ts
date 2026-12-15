import { pgTable, varchar } from 'drizzle-orm/pg-core';
import { idColumn, timestampColumns } from '../_shared/columns.js';

export const countries = pgTable('countries', {
  ...idColumn,
  code: varchar('code', { length: 10 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  logoUrl: varchar('logo_url', { length: 500 }),
  ...timestampColumns,
});

export type CountrySelect = typeof countries.$inferSelect;
