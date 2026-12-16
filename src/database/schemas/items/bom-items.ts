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

/**
 * `COMPONENT` — node cấu trúc con (thay cho WIP cũ): không trỏ
 * `items`, mang `code`/`name` nhập trực tiếp trên chính dòng, riêng cho vị trí đó trong cây của
 * đúng 1 sản phẩm — không tái sử dụng được. `SUPPLY` — node lá, trỏ `items.id`
 * (`type = SUPPLY`). Cấp 0 (chính item FG) không có giá trị nào ở đây — không phải một dòng
 * `bom_items`, không xuất hiện trong response `GET .../bom`.
 *
 */
export enum BomType {
  COMPONENT = 'COMPONENT',
  SUPPLY = 'SUPPLY',
}

export const bomTypeEnum = pgEnum('bom_node_type', [
  BomType.COMPONENT,
  BomType.SUPPLY,
]);

/**
 * One line of the BOM tree — a `COMPONENT` sub-assembly node (private to this tree, no `items`
 * row) or a `SUPPLY` leaf (`itemId`, không còn bảng `bom_materials` riêng).
 * `parentId` NULL nghĩa là node nằm ngay dưới Cấp 0 (dòng ảo,
 * không lưu ở đây). `level` stores 1-based
 * depth from Cấp 0, read straight into the response.
 *
 * Rules:
 * - Một node SUPPLY là lá bắt buộc — không được có con (`E052`, `BomsService`), không được gắn
 *   `bom_operations` (`E063`, `BomOperationsService`).
 * - Đúng 1 trong 2 hình dạng, ép bởi `chk_bom_items_node_shape`: `SUPPLY` → `itemId` có,
 *   `code`/`name`/`unitId`/`imageFileId` không; `COMPONENT` → ngược lại, `unitId` (ĐVT riêng)
 *   và `imageFileId` (ảnh riêng) tuỳ chọn.
 */
export const bomItems = pgTable(
  'bom_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    bomId: uuid('bom_id')
      .notNull()
      .references(() => boms.id, { onDelete: 'cascade' }),
    // Self-referencing forward reference — same AnyPgColumn thunk as items.clonedFromItemId.
    // NULL nghĩa là node nằm ngay dưới Cấp 0 (dòng ảo, không phải một bom_items thật — xem doc
    // comment phía trên).
    parentId: uuid('parent_id').references((): AnyPgColumn => bomItems.id, {
      onDelete: 'cascade',
    }),
    type: bomTypeEnum('type').notNull(),
    // `restrict`: một item đang được BOM tham chiếu không thể bị xoá cứng ra khỏi dưới chân nó.
    // NULL cho node `COMPONENT` — node đó không phải một item.
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'restrict',
    }),
    // Chỉ node `COMPONENT` dùng — mã/tên nhập tay riêng cho vị trí này, không phải danh mục dùng
    // chung. NULL ở `SUPPLY` (đọc từ `items` join thay vì lưu ở đây).
    code: varchar('code', { length: 50 }),
    name: varchar('name', { length: 255 }),
    // Chỉ node `COMPONENT` dùng (không gắn `items` nên không có unit để join) — chọn tự do. NULL bắt buộc ở `SUPPLY` (đọc `unit` qua join item).
    unitId: uuid('unit_id').references(() => units.id, {
      onDelete: 'restrict',
    }),
    // Ảnh riêng — chỉ node `COMPONENT` (không trỏ `items` nên không có ảnh để join). NULL bắt buộc
    // ở `SUPPLY` (đọc `image` qua join item).
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    level: integer('level').notNull().default(1),
    // Deterministic sibling ordering — the UI's "STT" (e.g. "1.0.3") is presentational, derived
    // from tree position + this.
    sortOrder: integer('sort_order').notNull().default(0),
    note: varchar('note', { length: 1000 }),
    // Chỉ `SUPPLY` — vật tư ngoài cấu trúc: được gắn cạnh node COMPONENT (miễn `E273`) và không bị
    // xoá ngầm khi node cha có thêm con COMPONENT (`docs/CODEMAPS/product-structure.md`).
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
    // Lưới an toàn tầng DB cho `BomsService.validateSupplyUniqueness` — cùng `itemId` không được
    // xuất hiện hai lần dưới cùng node cha. Tách theo NULL ≠ NULL của Postgres vì `parent_id NULL`
    // (ngay dưới Cấp 0) không được coi là "cùng cha" với chính nó qua so sánh `=` thường. Bỏ qua
    // dòng đã xoá mềm để thêm lại đúng vật tư vừa xoá không bị `E245`.
    uniqueIndex('uq_bom_items_bom_item_no_parent')
      .on(table.bomId, table.itemId)
      .where(sql`parent_id IS NULL AND deleted_at IS NULL`),
    uniqueIndex('uq_bom_items_bom_parent_item')
      .on(table.bomId, table.parentId, table.itemId)
      .where(sql`parent_id IS NOT NULL AND deleted_at IS NULL`),
  ],
);

export type BomItemSelect = typeof bomItems.$inferSelect;
