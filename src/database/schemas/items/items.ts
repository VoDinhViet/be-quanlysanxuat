import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { businessPartners } from '../business-partners/business-partners.js';
import { files } from '../core/files.js';
import { suppliers } from '../suppliers/suppliers.js';
import { units } from '../units/units.js';
import { users } from '../identity-access/users.js';
import { itemCategories } from './item-categories.js';

export enum ItemType {
  FG = 'FG',
  SUPPLY = 'SUPPLY',
}

export const itemTypeEnum = pgEnum('item_type', [ItemType.FG, ItemType.SUPPLY]);

export enum ItemStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
}

export const itemStatusEnum = pgEnum('item_status', [
  ItemStatus.ACTIVE,
  ItemStatus.INACTIVE,
]);

export const items = pgTable(
  'items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    revision: varchar('revision', { length: 50 }).notNull().default('R01'),
    name: varchar('name', { length: 255 }).notNull(),
    type: itemTypeEnum('type').notNull().default(ItemType.FG),
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    clonedFromItemId: uuid('cloned_from_item_id').references(
      (): AnyPgColumn => items.id,
      { onDelete: 'set null' },
    ),
    status: itemStatusEnum('status').notNull().default(ItemStatus.ACTIVE),
    note: varchar('note', { length: 1000 }),
    partnerId: uuid('partner_id').references(() => businessPartners.id, {
      onDelete: 'set null',
    }),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id, { onDelete: 'restrict' }),

    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    itemCategoryId: uuid('item_category_id').references(
      () => itemCategories.id,
      { onDelete: 'restrict' },
    ),
    minStock: numeric('min_stock', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    vatPercent: numeric('vat_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(10),
    supplyGrade: varchar('supply_grade', { length: 255 }),
    technicalStandard: varchar('technical_standard', { length: 255 }),
    dimensions: varchar('dimensions', { length: 255 }),
    specificWeight: numeric('specific_weight', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    colorSurface: varchar('color_surface', { length: 255 }),
    description: varchar('description', { length: 2000 }),
    origin: varchar('origin', { length: 255 }),
    leadTime: varchar('lead_time', { length: 100 }),

    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),

    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    check(
      'chk_items_vat_percent',
      sql`vat_percent >= 0 AND vat_percent <= 100`,
    ),
    index('idx_items_partner_id').on(table.partnerId),
    index('idx_items_unit_id').on(table.unitId),
    index('idx_items_supplier_id').on(table.supplierId),
    index('idx_items_item_category_id').on(table.itemCategoryId),
    index('idx_items_cloned_from_item_id').on(table.clonedFromItemId),
    index('idx_items_created_by').on(table.createdBy),
    index('idx_items_image_file_id').on(table.imageFileId),
    index('idx_items_type').on(table.type),
    index('idx_items_status').on(table.status),
    uniqueIndex('uq_items_code_revision_active')
      .on(table.code, table.revision)
      .where(sql`deleted_at IS NULL`),
  ],
);

export type ItemSelect = typeof items.$inferSelect;
