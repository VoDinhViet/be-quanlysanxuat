import { pgTable, varchar } from 'drizzle-orm/pg-core';
import { idColumn, timestampColumns } from '../_shared/columns.js';

/** Nhóm vật tư do người dùng tự quản (vật tư mài, vật tư hàn, bulong, thép...) — chỉ để phân loại
 * và thống kê, gắn tuỳ chọn vào `items.itemCategoryId`. */
export const itemCategories = pgTable('item_categories', {
  ...idColumn,
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  description: varchar('description', { length: 500 }),
  ...timestampColumns,
});

export type ItemCategorySelect = typeof itemCategories.$inferSelect;
