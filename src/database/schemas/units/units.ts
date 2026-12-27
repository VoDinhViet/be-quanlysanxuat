import { sql } from 'drizzle-orm';
import { pgEnum, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export enum UnitType {
  QUANTITY = 'QUANTITY',
  WEIGHT = 'WEIGHT',
  LENGTH = 'LENGTH',
  VOLUME = 'VOLUME',
}

export const unitTypeEnum = pgEnum('unit_type', [
  UnitType.QUANTITY,
  UnitType.WEIGHT,
  UnitType.LENGTH,
  UnitType.VOLUME,
]);

export enum UnitStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
}

export const unitStatusEnum = pgEnum('unit_status', [
  UnitStatus.ACTIVE,
  UnitStatus.INACTIVE,
]);

export const units = pgTable('units', {
  id: uuid('id')
    .default(sql`uuidv7()`)
    .primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  type: unitTypeEnum('type').notNull().default(UnitType.QUANTITY),
  status: unitStatusEnum('status').notNull().default(UnitStatus.ACTIVE),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export type UnitSelect = typeof units.$inferSelect;
