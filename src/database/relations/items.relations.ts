import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const itemsRelations = defineRelationsPart(schema, (r) => ({
  bomItems: {
    bom: r.one.boms({
      from: r.bomItems.bomId,
      to: r.boms.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.bomItems.itemId,
      to: r.items.id,
    }),
    unit: r.one.units({
      from: r.bomItems.unitId,
      to: r.units.id,
    }),
    imageFile: r.one.files({
      from: r.bomItems.imageFileId,
      to: r.files.id,
    }),
    creatorBy: r.one.users({
      from: r.bomItems.createdBy,
      to: r.users.id,
    }),
  },
  bomLines: {
    product: r.one.items({
      from: r.bomLines.productId,
      to: r.items.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.bomLines.itemId,
      to: r.items.id,
      optional: false,
    }),
    productOperation: r.one.productOperations({
      from: r.bomLines.productOperationId,
      to: r.productOperations.id,
    }),
    creatorBy: r.one.users({
      from: r.bomLines.createdBy,
      to: r.users.id,
    }),
  },
  bomOperations: {
    bomItem: r.one.bomItems({
      from: r.bomOperations.bomItemId,
      to: r.bomItems.id,
      optional: false,
    }),
    operation: r.one.operations({
      from: r.bomOperations.operationId,
      to: r.operations.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.bomOperations.createdBy,
      to: r.users.id,
    }),
  },
  boms: {
    item: r.one.items({
      from: r.boms.itemId,
      to: r.items.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.boms.createdBy,
      to: r.users.id,
    }),
    bomItems: r.many.bomItems(),
  },
  itemFiles: {
    item: r.one.items({
      from: r.itemFiles.itemId,
      to: r.items.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.itemFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  itemOperationLogs: {
    item: r.one.items({
      from: r.itemOperationLogs.itemId,
      to: r.items.id,
      optional: false,
    }),
    operation: r.one.operations({
      from: r.itemOperationLogs.operationId,
      to: r.operations.id,
      optional: false,
    }),
    bomItem: r.one.bomItems({
      from: r.itemOperationLogs.bomItemId,
      to: r.bomItems.id,
    }),
    performerBy: r.one.users({
      from: r.itemOperationLogs.performedBy,
      to: r.users.id,
    }),
  },
  items: {
    files: r.many.itemFiles(),
    units: r.many.itemUnits(),
    partner: r.one.businessPartners({
      from: r.items.partnerId,
      to: r.businessPartners.id,
    }),
    unit: r.one.units({
      from: r.items.unitId,
      to: r.units.id,
      optional: false,
    }),
    supplier: r.one.suppliers({
      from: r.items.supplierId,
      to: r.suppliers.id,
    }),
    itemCategory: r.one.itemCategories({
      from: r.items.itemCategoryId,
      to: r.itemCategories.id,
    }),
    creatorBy: r.one.users({
      from: r.items.createdBy,
      to: r.users.id,
    }),
    imageFile: r.one.files({
      from: r.items.imageFileId,
      to: r.files.id,
    }),
    clonedFrom: r.one.items({
      from: r.items.clonedFromItemId,
      to: r.items.id,
    }),
  },
  itemUnits: {
    item: r.one.items({
      from: r.itemUnits.itemId,
      to: r.items.id,
      optional: false,
    }),
    unit: r.one.units({
      from: r.itemUnits.unitId,
      to: r.units.id,
      optional: false,
    }),
  },
  productOperations: {
    product: r.one.items({
      from: r.productOperations.productId,
      to: r.items.id,
      optional: false,
    }),
    operation: r.one.operations({
      from: r.productOperations.operationId,
      to: r.operations.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.productOperations.createdBy,
      to: r.users.id,
    }),
  },
  routingOperations: {
    bom: r.one.boms({
      from: r.routingOperations.bomId,
      to: r.boms.id,
      optional: false,
    }),
    operation: r.one.operations({
      from: r.routingOperations.operationId,
      to: r.operations.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.routingOperations.createdBy,
      to: r.users.id,
    }),
  },
}));
