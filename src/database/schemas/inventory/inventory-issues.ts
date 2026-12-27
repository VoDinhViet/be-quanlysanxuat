import { sql } from 'drizzle-orm';
import {
  date,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { departments } from '../core/departments.js';
import {
  InventoryDocumentStatus,
  inventoryDocumentStatusEnum,
} from './inventory-documents.js';
import { outboundOrders } from './outbound-orders.js';
import { productionJobs } from '../production/production-jobs.js';
import { productionOrders } from '../production/production-orders.js';
import { users } from '../identity-access/users.js';

export enum InventoryIssueType {
  PRODUCTION = 'PRODUCTION',
  SALES = 'SALES',
  RETURN = 'RETURN',
}

export const inventoryIssueTypeEnum = pgEnum('inventory_issue_type', [
  InventoryIssueType.PRODUCTION,
  InventoryIssueType.SALES,
  InventoryIssueType.RETURN,
]);

export const inventoryIssues = pgTable(
  'inventory_issues',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    issueType: inventoryIssueTypeEnum('issue_type').notNull(),
    status: inventoryDocumentStatusEnum('status')
      .notNull()
      .default(InventoryDocumentStatus.DRAFT),
    issueDate: date('issue_date', { mode: 'date' }).notNull(),
    productionOrderId: uuid('production_order_id').references(
      () => productionOrders.id,
      { onDelete: 'set null' },
    ),
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'set null' },
    ),
    outboundOrderId: uuid('outbound_order_id').references(
      () => outboundOrders.id,
      { onDelete: 'set null' },
    ),
    departmentId: uuid('department_id').references(() => departments.id, {
      onDelete: 'set null',
    }),
    requestedBy: uuid('requested_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    note: varchar('note', { length: 1000 }),
    postedBy: uuid('posted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    postedAt: timestamp('posted_at'),
    postNote: varchar('post_note', { length: 500 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_inventory_issues_status').on(table.status),
    index('idx_inventory_issues_issue_type').on(table.issueType),
    index('idx_inventory_issues_issue_date').on(table.issueDate),
    index('idx_inventory_issues_production_order_id').on(
      table.productionOrderId,
    ),
    index('idx_inventory_issues_production_job_id').on(table.productionJobId),
    index('idx_inventory_issues_outbound_order_id').on(table.outboundOrderId),
    index('idx_inventory_issues_department_id').on(table.departmentId),
    index('idx_inventory_issues_created_by').on(table.createdBy),
    index('idx_inventory_issues_requested_by').on(table.requestedBy),
    index('idx_inventory_issues_posted_by').on(table.postedBy),
  ],
);

export type InventoryIssueSelect = typeof inventoryIssues.$inferSelect;
