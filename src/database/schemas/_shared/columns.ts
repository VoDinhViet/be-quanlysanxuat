import { timestamp, uuid } from 'drizzle-orm/pg-core';

/** Cột dùng chung của các bảng; mỗi bảng spread những cột nó cần để cách đặt tên và kiểu luôn giống nhau. */
export const idColumn = {
  id: uuid('id').defaultRandom().primaryKey(),
};

/** Bảng chỉ ghi nhận lúc tạo (log, file đính kèm) dùng cột này thay cho `timestampColumns`. */
export const createdAtColumn = {
  createdAt: timestamp('created_at').defaultNow().notNull(),
};

export const timestampColumns = {
  ...createdAtColumn,
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

/** Xoá mềm: mọi truy vấn cần ẩn bản ghi đã xoá phải lọc `deletedAt` (xem `.claude/rules/database.md`). */
export const deletedAtColumn = {
  deletedAt: timestamp('deleted_at'),
};
