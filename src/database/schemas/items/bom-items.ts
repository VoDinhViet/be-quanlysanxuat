import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { boms } from './boms.js';
import { files } from '../core/files.js';
import { items } from './items.js';
import { units } from '../units/units.js';
import { users } from '../identity-access/users.js';

export enum BomType {
  COMPONENT = 'COMPONENT',
  SUPPLY = 'SUPPLY',
}

export const bomTypeEnum = pgEnum('bom_node_type', [
  BomType.COMPONENT,
  BomType.SUPPLY,
]);

export const bomItems = pgTable(
  'bom_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    bomId: uuid('bom_id')
      .notNull()
      .references(() => boms.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => bomItems.id, {
      onDelete: 'cascade',
    }),
    type: bomTypeEnum('type').notNull(),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'restrict',
    }),
    code: varchar('code', { length: 50 }),
    name: varchar('name', { length: 255 }),
    unitId: uuid('unit_id').references(() => units.id, {
      onDelete: 'restrict',
    }),
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    level: integer('level').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    note: varchar('note', { length: 1000 }),
    isOffStructure: boolean('is_off_structure').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),

    deletedAt: timestamp('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  (table) => [
    index('idx_bom_items_bom_id').on(table.bomId),
    index('idx_bom_items_parent_id').on(table.parentId),
    index('idx_bom_items_item_id').on(table.itemId),
    index('idx_bom_items_created_by').on(table.createdBy),
    index('idx_bom_items_unit_id').on(table.unitId),
    index('idx_bom_items_image_file_id').on(table.imageFileId),
    check('chk_bom_items_quantity_positive', sql`quantity > 0`),
    check(
      'chk_bom_items_node_shape',
      sql`(type = 'SUPPLY' AND item_id IS NOT NULL AND code IS NULL AND name IS NULL
          AND unit_id IS NULL AND image_file_id IS NULL)
        OR (type = 'COMPONENT' AND item_id IS NULL AND code IS NOT NULL AND name IS NOT NULL)`,
    ),
    check(
      'chk_bom_items_off_structure_supply',
      sql`NOT is_off_structure OR type = 'SUPPLY'`,
    ),
    uniqueIndex('uq_bom_items_bom_item_no_parent')
      .on(table.bomId, table.itemId)
      .where(sql`parent_id IS NULL AND deleted_at IS NULL`),
    uniqueIndex('uq_bom_items_bom_parent_item')
      .on(table.bomId, table.parentId, table.itemId)
      .where(sql`parent_id IS NOT NULL AND deleted_at IS NULL`),
  ],
);

export type BomItemSelect = typeof bomItems.$inferSelect;
