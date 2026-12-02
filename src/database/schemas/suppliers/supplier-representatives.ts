import { boolean, index, pgTable, uuid, varchar } from 'drizzle-orm/pg-core';

import { suppliers } from './suppliers';
import { createdAtColumn, idColumn } from '../_shared/columns';

/** 1-many with suppliers: a supplier can have multiple representatives, replace-all on update —
 * no `updatedAt`, a row is deleted and reinserted rather than mutated (same reasoning as
 * `customer_contacts`). */
export const supplierRepresentatives = pgTable(
  'supplier_representatives',
  {
    ...idColumn,
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    phoneNumber: varchar('phone_number', { length: 30 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_supplier_representatives_supplier_id').on(table.supplierId),
  ],
);

export type SupplierRepresentativeSelect =
  typeof supplierRepresentatives.$inferSelect;
