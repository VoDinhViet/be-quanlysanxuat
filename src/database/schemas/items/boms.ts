import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { items } from './items.js';
import { users } from '../identity-access/users.js';

export const boms = pgTable(
  'boms',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .unique()
      .references(() => items.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [index('idx_boms_created_by').on(table.createdBy)],
);

export type BomSelect = typeof boms.$inferSelect;
