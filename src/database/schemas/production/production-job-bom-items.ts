import { sql } from 'drizzle-orm';
import {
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

import { files } from '../core/files.js';
import { suppliedByPartyEnum } from '../items/bom-lines.js';
import { items } from '../items/items.js';
import { productionJobOperations } from './production-job-operations.js';
import { productionJobs } from './production-jobs.js';

/**
 * Loại node trong snapshot BOM của Job: `FG` là chính sản phẩm của Job, `PRODUCT` là sản phẩm con,
 * `SUPPLY` là vật tư. `COMPONENT` chỉ còn ở Job tạo trước VĐ05, bỏ ở migration thu gọn.
 */
export enum ProductionJobBomItemType {
  FG = 'FG',
  PRODUCT = 'PRODUCT',
  COMPONENT = 'COMPONENT',
  SUPPLY = 'SUPPLY',
}

export const productionJobBomItemTypeEnum = pgEnum(
  'production_job_bom_item_type',
  [
    ProductionJobBomItemType.FG,
    ProductionJobBomItemType.COMPONENT,
    ProductionJobBomItemType.SUPPLY,
    ProductionJobBomItemType.PRODUCT,
  ],
);

/**
 * Snapshot cấu trúc sản phẩm của Job, chụp lúc tạo Job hoặc `reloadSnapshot`; sửa BOM sau đó không
 * ảnh hưởng Job.
 *
 * Rules:
 * - `code`/`name`/`revision` là bản chụp để hiển thị; `itemId` chỉ để tham khảo.
 * - Node `FG` (nếu sản phẩm có công đoạn) và các dòng BOM của chính sản phẩm có `parentId = null`;
 *   `FG` đứng cuối theo `sortOrder`.
 * - `level` là độ sâu: `0` với node `FG`, `1` với dòng của chính sản phẩm.
 * - `plannedQuantity` nhân dồn định mức qua các cấp; không CHECK `> 0` vì có thể tròn về 0.
 * - `imageFileId` giữ liên kết sống (khác `code`/`name`) vì `files` chỉ ghi một lần.
 * - Không `updatedAt`: tiến độ nằm ở `production_job_operations`.
 */
export const productionJobBomItems = pgTable(
  'production_job_bom_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references(
      (): AnyPgColumn => productionJobBomItems.id,
      { onDelete: 'cascade' },
    ),
    itemType: productionJobBomItemTypeEnum('item_type').notNull(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    revision: varchar('revision', { length: 50 }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    plannedQuantity: numeric('planned_quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    level: integer('level').notNull().default(1),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'set null',
    }),
    imageFileId: uuid('image_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    // Công đoạn của node cha nơi node này được dùng hoặc lắp, chụp từ `bom_lines`.
    // Tên FK đặt tay: tên tự sinh vượt 63 ký tự.
    productionJobOperationId: uuid('production_job_operation_id').references(
      (): AnyPgColumn => productionJobOperations.id,
      {
        name: 'fk_production_job_bom_items_production_job_operation_id',
        onDelete: 'set null',
      },
    ),
    // Bản chụp `bom_lines.supplied_by`, chỉ node SUPPLY có.
    suppliedBy: suppliedByPartyEnum('supplied_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_production_job_bom_items_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_bom_items_parent_id').on(table.parentId),
    index('idx_production_job_bom_items_item_id').on(table.itemId),
    index('idx_production_job_bom_items_image_file_id').on(table.imageFileId),
    index('idx_production_job_bom_items_production_job_operation_id').on(
      table.productionJobOperationId,
    ),
    check('chk_production_job_bom_items_quantity_positive', sql`quantity > 0`),
    // Mỗi Job nhiều nhất một node FG. Viết literal: predicate của partial index không nhận tham số.
    uniqueIndex('uq_production_job_bom_items_final_assembly')
      .on(table.productionJobId)
      .where(sql`item_type = 'FG'`),
  ],
);

export type ProductionJobBomItemSelect =
  typeof productionJobBomItems.$inferSelect;
