import { index, pgTable, uuid } from 'drizzle-orm/pg-core';
import { items } from './items.js';
import { users } from '../identity-access/users.js';
import { idColumn, timestampColumns } from '../_shared/columns.js';

/** Header row: exactly one BOM per item. Body rows live in `bom_items`. */
export const boms = pgTable(
  'boms',
  {
    ...idColumn,
    itemId: uuid('item_id')
      .notNull()
      .unique()
      .references(() => items.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestampColumns,
  },
  (table) => [index('idx_boms_created_by').on(table.createdBy)],
);

export type BomSelect = typeof boms.$inferSelect;
