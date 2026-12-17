import { sql } from 'drizzle-orm';
import {
  boolean,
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

/** FG: sản phẩm, có BOM và công đoạn, dùng được làm sản phẩm con. SUPPLY: vật tư, không có BOM. */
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

/**
 * Danh mục hàng hoá dùng chung cho cả FG/SUPPLY — gộp `products`+`materials` cũ, một bảng, một
 * module `/items`.
 *
 * Rules:
 * - `supplierId`/`minStock`/8 cột mở rộng bên dưới chỉ có ý nghĩa với SUPPLY — luôn
 *   nullable/mặc định trên FG, không tách bảng phụ.
 * - `itemCategoryId` là nhóm vật tư do người dùng tự quản, tuỳ chọn, chỉ dùng cho SUPPLY; `type`
 *   vẫn là thứ phân loại FG/SUPPLY.
 * - Cặp `(code, revision)` unique theo partial index (chỉ dòng còn sống) chứ không phải
 *   `.unique()` toàn bảng — khác quy ước chung của `.claude/rules/database.md`'s "Soft delete"
 *   (cố tình, đã bàn với người yêu cầu): một mã bị xoá mềm phải dùng lại được, vì `code` còn tự
 *   sinh (`VTxxxx`/`SPxxxx`) nên giữ mã chết vĩnh viễn sẽ làm hụt dải số một cách vô ích.
 *   `revision` cho phép cùng một `code` tồn tại ở nhiều phiên bản
 *   (`docs/CODEMAPS/product-structure.md`).
 */
export const items = pgTable(
  'items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    revision: varchar('revision', { length: 50 }).notNull().default('R01'),
    name: varchar('name', { length: 255 }).notNull(),
    type: itemTypeEnum('type').notNull().default(ItemType.FG),
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    // Self-referencing forward reference — needs the explicit `AnyPgColumn` return type to break
    // TypeScript's circular inference within the same table. Lineage only ("Sao chép từ"); a clone
    // is a fully independent item.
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

    // Chỉ SUPPLY dùng — nullable/mặc định trên FG.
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
    // Thuế suất VAT mặc định, chép xuống dòng PO khi sinh đơn (VĐ10).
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
    // false: BOM chuyển từ Part, vật tư đang tạm ở công đoạn 1, chưa ai rà; LSX chứa sản phẩm bị
    // chặn duyệt (`E373`) đến khi bấm Xác nhận BOM.
    isBomConfirmed: boolean('is_bom_confirmed').notNull().default(true),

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
    // Partial unique index — thật sự enforce (khác partial index chỉ để tăng tốc,
    // `.claude/rules/database.md`) — chặn trùng cặp `(code, revision)` giữa các dòng còn sống,
    // không phải `code` riêng lẻ (cùng `code` được phép ở nhiều `revision` khác nhau).
    uniqueIndex('uq_items_code_revision_active')
      .on(table.code, table.revision)
      .where(sql`deleted_at IS NULL`),
  ],
);

export type ItemSelect = typeof items.$inferSelect;
