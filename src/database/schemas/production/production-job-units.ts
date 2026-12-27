import { sql } from 'drizzle-orm';
import { pgTable, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core';

import { units } from '../units/units.js';

export const productionJobUnits = pgTable(
  'production_job_units',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id, { onDelete: 'restrict' }),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique('uq_production_job_units_unit_code_name').on(
      table.unitId,
      table.code,
      table.name,
    ),
  ],
);

export type ProductionJobUnitSelect = typeof productionJobUnits.$inferSelect;
