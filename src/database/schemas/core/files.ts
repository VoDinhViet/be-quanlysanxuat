import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from '../identity-access/users.js';

export enum FileKind {
  IMAGE = 'IMAGE',
  DOCUMENT = 'DOCUMENT',
  EVIDENCE = 'EVIDENCE',
}

export const fileKindEnum = pgEnum('file_kind', [
  FileKind.IMAGE,
  FileKind.DOCUMENT,
  FileKind.EVIDENCE,
]);

export enum UploadType {
  USER_AVATAR = 'USER_AVATAR',
  SUPPLY_IMAGE = 'SUPPLY_IMAGE',
  SUPPLY_DOCUMENT = 'SUPPLY_DOCUMENT',
  PRODUCT_IMAGE = 'PRODUCT_IMAGE',
  PRODUCT_DOCUMENT = 'PRODUCT_DOCUMENT',
  SUPPLIER_LOGO = 'SUPPLIER_LOGO',
  SUPPLIER_DOCUMENT = 'SUPPLIER_DOCUMENT',
  BOM_ITEM_DRAWING = 'BOM_ITEM_DRAWING',
  ORDER_DOCUMENT = 'ORDER_DOCUMENT',
  IQC_EVIDENCE = 'IQC_EVIDENCE',
  IQC_DISPOSITION_EVIDENCE = 'IQC_DISPOSITION_EVIDENCE',
  OQC_EVIDENCE = 'OQC_EVIDENCE',
  OQC_DISPOSITION_EVIDENCE = 'OQC_DISPOSITION_EVIDENCE',
  PRODUCTION_OPERATION_EVIDENCE = 'PRODUCTION_OPERATION_EVIDENCE',
  SUPPLIER_RETURN_EVIDENCE = 'SUPPLIER_RETURN_EVIDENCE',
  ITEM_DOCUMENT = 'ITEM_DOCUMENT',
  BOM_ITEM_IMAGE = 'BOM_ITEM_IMAGE',
  PRODUCTION_ORDER_SIGNED_DOCUMENT = 'PRODUCTION_ORDER_SIGNED_DOCUMENT',
  QUOTATION_SUPPLIER_EVIDENCE = 'QUOTATION_SUPPLIER_EVIDENCE',
  INVENTORY_ISSUE_EVIDENCE = 'INVENTORY_ISSUE_EVIDENCE',
  PAYMENT_REQUEST_DOCUMENT = 'PAYMENT_REQUEST_DOCUMENT',
  INVENTORY_RECEIPT_DOCUMENT = 'INVENTORY_RECEIPT_DOCUMENT',
  NCR_EVIDENCE = 'NCR_EVIDENCE',
}

export const uploadTypeEnum = pgEnum('upload_type', [
  UploadType.USER_AVATAR,
  UploadType.SUPPLY_IMAGE,
  UploadType.SUPPLY_DOCUMENT,
  UploadType.PRODUCT_IMAGE,
  UploadType.PRODUCT_DOCUMENT,
  UploadType.SUPPLIER_LOGO,
  UploadType.SUPPLIER_DOCUMENT,
  UploadType.BOM_ITEM_DRAWING,
  UploadType.ORDER_DOCUMENT,
  UploadType.IQC_EVIDENCE,
  UploadType.IQC_DISPOSITION_EVIDENCE,
  UploadType.OQC_EVIDENCE,
  UploadType.OQC_DISPOSITION_EVIDENCE,
  UploadType.PRODUCTION_OPERATION_EVIDENCE,
  UploadType.SUPPLIER_RETURN_EVIDENCE,
  UploadType.ITEM_DOCUMENT,
  UploadType.BOM_ITEM_IMAGE,
  UploadType.PRODUCTION_ORDER_SIGNED_DOCUMENT,
  UploadType.QUOTATION_SUPPLIER_EVIDENCE,
  UploadType.INVENTORY_ISSUE_EVIDENCE,
  UploadType.PAYMENT_REQUEST_DOCUMENT,
  UploadType.INVENTORY_RECEIPT_DOCUMENT,
  UploadType.NCR_EVIDENCE,
]);

export const files = pgTable(
  'files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    storageKey: varchar('storage_key', { length: 500 }).notNull().unique(),
    thumbnailStorageKey: varchar('thumbnail_storage_key', { length: 500 }),
    originalName: varchar('original_name', { length: 255 }).notNull(),
    mimetype: varchar('mimetype', { length: 100 }).notNull(),
    size: integer('size').notNull(),
    checksum: varchar('checksum', { length: 64 }),
    type: uploadTypeEnum('type').notNull(),
    kind: fileKindEnum('kind').notNull(),
    storageDriver: varchar('storage_driver', { length: 20 })
      .notNull()
      .default('local'),
    uploadedBy: uuid('uploaded_by').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    linkedAt: timestamp('linked_at'),
    draftExpiresAt: timestamp('draft_expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_files_uploaded_by').on(table.uploadedBy),
    check('chk_files_size_non_negative', sql`size >= 0`),
  ],
);

export type FileSelect = typeof files.$inferSelect;
