import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const purchasingRelations = defineRelationsPart(schema, (r) => ({
  paymentRequestFiles: {
    paymentRequest: r.one.paymentRequests({
      from: r.paymentRequestFiles.paymentRequestId,
      to: r.paymentRequests.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.paymentRequestFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  paymentRequestLogs: {
    paymentRequest: r.one.paymentRequests({
      from: r.paymentRequestLogs.paymentRequestId,
      to: r.paymentRequests.id,
      optional: false,
    }),
    performerBy: r.one.users({
      from: r.paymentRequestLogs.performedBy,
      to: r.users.id,
    }),
  },
  paymentRequestItems: {
    purchaseOrder: r.one.purchaseOrders({
      from: r.paymentRequestItems.purchaseOrderId,
      to: r.purchaseOrders.id,
      optional: false,
    }),
  },
  paymentRequests: {
    supplier: r.one.suppliers({
      from: r.paymentRequests.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    items: r.many.paymentRequestItems({
      from: r.paymentRequests.id,
      to: r.paymentRequestItems.paymentRequestId,
    }),
    sentByUser: r.one.users({
      from: r.paymentRequests.sentBy,
      to: r.users.id,
    }),
    rejectedByUser: r.one.users({
      from: r.paymentRequests.rejectedBy,
      to: r.users.id,
    }),
    paidByUser: r.one.users({
      from: r.paymentRequests.paidBy,
      to: r.users.id,
    }),
    cancelledByUser: r.one.users({
      from: r.paymentRequests.cancelledBy,
      to: r.users.id,
    }),
    creatorBy: r.one.users({
      from: r.paymentRequests.createdBy,
      to: r.users.id,
    }),
    files: r.many.paymentRequestFiles(),
  },
  purchaseOrderItems: {
    purchaseOrder: r.one.purchaseOrders({
      from: r.purchaseOrderItems.purchaseOrderId,
      to: r.purchaseOrders.id,
      optional: false,
    }),
    purchaseRequestItem: r.one.purchaseRequestItems({
      from: r.purchaseOrderItems.purchaseRequestItemId,
      to: r.purchaseRequestItems.id,
      optional: false,
    }),
    quotationItemSupplier: r.one.purchaseQuotationItemSuppliers({
      from: r.purchaseOrderItems.quotationItemSupplierId,
      to: r.purchaseQuotationItemSuppliers.id,
    }),
  },
  purchaseOrders: {
    supplier: r.one.suppliers({
      from: r.purchaseOrders.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    quotation: r.one.purchaseQuotations({
      from: r.purchaseOrders.quotationId,
      to: r.purchaseQuotations.id,
    }),
    assignedUser: r.one.users({
      from: r.purchaseOrders.assignedUserId,
      to: r.users.id,
    }),
    ordererBy: r.one.users({
      from: r.purchaseOrders.orderedBy,
      to: r.users.id,
    }),
    cancellerBy: r.one.users({
      from: r.purchaseOrders.cancelledBy,
      to: r.users.id,
    }),
    closerBy: r.one.users({
      from: r.purchaseOrders.closedBy,
      to: r.users.id,
    }),
    creatorBy: r.one.users({
      from: r.purchaseOrders.createdBy,
      to: r.users.id,
    }),
    items: r.many.purchaseOrderItems(),
  },
  purchaseQuotationItemAllocations: {
    quotationItem: r.one.purchaseQuotationItems({
      from: r.purchaseQuotationItemAllocations.quotationItemId,
      to: r.purchaseQuotationItems.id,
      optional: false,
    }),
    purchaseRequestItem: r.one.purchaseRequestItems({
      from: r.purchaseQuotationItemAllocations.purchaseRequestItemId,
      to: r.purchaseRequestItems.id,
      optional: false,
    }),
  },
  purchaseQuotationItems: {
    quotation: r.one.purchaseQuotations({
      from: r.purchaseQuotationItems.quotationId,
      to: r.purchaseQuotations.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.purchaseQuotationItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    allocations: r.many.purchaseQuotationItemAllocations(),
    suppliers: r.many.purchaseQuotationItemSuppliers(),
  },
  purchaseQuotationItemSupplierFiles: {
    quotationItemSupplier: r.one.purchaseQuotationItemSuppliers({
      from: r.purchaseQuotationItemSupplierFiles.quotationItemSupplierId,
      to: r.purchaseQuotationItemSuppliers.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.purchaseQuotationItemSupplierFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  purchaseQuotationItemSuppliers: {
    quotationItem: r.one.purchaseQuotationItems({
      from: r.purchaseQuotationItemSuppliers.quotationItemId,
      to: r.purchaseQuotationItems.id,
      optional: false,
    }),
    supplier: r.one.suppliers({
      from: r.purchaseQuotationItemSuppliers.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    selectorBy: r.one.users({
      from: r.purchaseQuotationItemSuppliers.selectedBy,
      to: r.users.id,
    }),
    files: r.many.purchaseQuotationItemSupplierFiles(),
  },
  purchaseQuotations: {
    senderBy: r.one.users({
      from: r.purchaseQuotations.sentBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.purchaseQuotations.approvedBy,
      to: r.users.id,
    }),
    cancellerBy: r.one.users({
      from: r.purchaseQuotations.cancelledBy,
      to: r.users.id,
    }),
    creatorBy: r.one.users({
      from: r.purchaseQuotations.createdBy,
      to: r.users.id,
    }),
    items: r.many.purchaseQuotationItems(),
  },
}));
