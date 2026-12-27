import { sql } from 'drizzle-orm';
import { pgTable, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';

export const productionJobItems = pgTable(
  'production_job_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique('uq_production_job_items_item_code_name').on(
      table.itemId,
      table.code,
      table.name,
    ),
  ],
);

export type ProductionJobItemSelect = typeof productionJobItems.$inferSelect;
