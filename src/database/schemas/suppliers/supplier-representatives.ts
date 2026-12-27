import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { suppliers } from './suppliers.js';

export const supplierRepresentatives = pgTable(
  'supplier_representatives',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    phoneNumber: varchar('phone_number', { length: 30 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_supplier_representatives_supplier_id').on(table.supplierId),
  ],
);

export type SupplierRepresentativeSelect =
  typeof supplierRepresentatives.$inferSelect;
