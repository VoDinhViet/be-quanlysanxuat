import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const inventoryRelations = defineRelationsPart(schema, (r) => ({
  inventoryAdjustmentItems: {
    adjustment: r.one.inventoryAdjustments({
      from: r.inventoryAdjustmentItems.adjustmentId,
      to: r.inventoryAdjustments.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.inventoryAdjustmentItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    unit: r.one.units({
      from: r.inventoryAdjustmentItems.unitId,
      to: r.units.id,
      optional: false,
    }),
  },
  inventoryAdjustments: {
    creatorBy: r.one.users({
      from: r.inventoryAdjustments.createdBy,
      to: r.users.id,
    }),
    posterBy: r.one.users({
      from: r.inventoryAdjustments.postedBy,
      to: r.users.id,
    }),
    items: r.many.inventoryAdjustmentItems(),
  },
  inventoryBalances: {
    item: r.one.items({
      from: r.inventoryBalances.itemId,
      to: r.items.id,
      optional: false,
    }),
  },
  inventoryIssueFiles: {
    issue: r.one.inventoryIssues({
      from: r.inventoryIssueFiles.issueId,
      to: r.inventoryIssues.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.inventoryIssueFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  inventoryIssueItems: {
    issue: r.one.inventoryIssues({
      from: r.inventoryIssueItems.issueId,
      to: r.inventoryIssues.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.inventoryIssueItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    orderItem: r.one.orderItems({
      from: r.inventoryIssueItems.orderItemId,
      to: r.orderItems.id,
    }),
    unit: r.one.units({
      from: r.inventoryIssueItems.unitId,
      to: r.units.id,
      optional: false,
    }),
  },
  inventoryIssues: {
    productionOrder: r.one.productionOrders({
      from: r.inventoryIssues.productionOrderId,
      to: r.productionOrders.id,
    }),
    productionJob: r.one.productionJobs({
      from: r.inventoryIssues.productionJobId,
      to: r.productionJobs.id,
    }),
    outboundOrder: r.one.outboundOrders({
      from: r.inventoryIssues.outboundOrderId,
      to: r.outboundOrders.id,
    }),
    department: r.one.departments({
      from: r.inventoryIssues.departmentId,
      to: r.departments.id,
    }),
    requesterBy: r.one.users({
      from: r.inventoryIssues.requestedBy,
      to: r.users.id,
    }),
    posterBy: r.one.users({
      from: r.inventoryIssues.postedBy,
      to: r.users.id,
    }),
    creatorBy: r.one.users({
      from: r.inventoryIssues.createdBy,
      to: r.users.id,
    }),
    items: r.many.inventoryIssueItems(),
    files: r.many.inventoryIssueFiles(),
  },
  inventoryReceiptFiles: {
    receipt: r.one.inventoryReceipts({
      from: r.inventoryReceiptFiles.receiptId,
      to: r.inventoryReceipts.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.inventoryReceiptFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  inventoryReceiptItems: {
    receipt: r.one.inventoryReceipts({
      from: r.inventoryReceiptItems.receiptId,
      to: r.inventoryReceipts.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.inventoryReceiptItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    purchaseOrderItem: r.one.purchaseOrderItems({
      from: r.inventoryReceiptItems.purchaseOrderItemId,
      to: r.purchaseOrderItems.id,
    }),
    unit: r.one.units({
      from: r.inventoryReceiptItems.unitId,
      to: r.units.id,
      optional: false,
    }),
  },
  inventoryReceipts: {
    supplier: r.one.suppliers({
      from: r.inventoryReceipts.supplierId,
      to: r.suppliers.id,
    }),
    partner: r.one.businessPartners({
      from: r.inventoryReceipts.partnerId,
      to: r.businessPartners.id,
    }),
    purchaseRequest: r.one.purchaseRequests({
      from: r.inventoryReceipts.purchaseRequestId,
      to: r.purchaseRequests.id,
    }),
    productionOrder: r.one.productionOrders({
      from: r.inventoryReceipts.productionOrderId,
      to: r.productionOrders.id,
    }),
    productionJob: r.one.productionJobs({
      from: r.inventoryReceipts.productionJobId,
      to: r.productionJobs.id,
    }),
    confirmerBy: r.one.users({
      from: r.inventoryReceipts.confirmedBy,
      to: r.users.id,
    }),
    posterBy: r.one.users({
      from: r.inventoryReceipts.postedBy,
      to: r.users.id,
    }),
    creatorBy: r.one.users({
      from: r.inventoryReceipts.createdBy,
      to: r.users.id,
    }),
    items: r.many.inventoryReceiptItems(),
    files: r.many.inventoryReceiptFiles(),
  },
  inventoryRequisitionItems: {
    requisition: r.one.inventoryRequisitions({
      from: r.inventoryRequisitionItems.requisitionId,
      to: r.inventoryRequisitions.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.inventoryRequisitionItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    unit: r.one.units({
      from: r.inventoryRequisitionItems.unitId,
      to: r.units.id,
      optional: false,
    }),
  },
  inventoryRequisitions: {
    department: r.one.departments({
      from: r.inventoryRequisitions.departmentId,
      to: r.departments.id,
    }),
    productionOrder: r.one.productionOrders({
      from: r.inventoryRequisitions.productionOrderId,
      to: r.productionOrders.id,
    }),
    productionJob: r.one.productionJobs({
      from: r.inventoryRequisitions.productionJobId,
      to: r.productionJobs.id,
    }),
    productionJobOperation: r.one.productionJobOperations({
      from: r.inventoryRequisitions.productionJobOperationId,
      to: r.productionJobOperations.id,
    }),
    inventoryIssue: r.one.inventoryIssues({
      from: r.inventoryRequisitions.inventoryIssueId,
      to: r.inventoryIssues.id,
    }),
    creatorBy: r.one.users({
      from: r.inventoryRequisitions.createdBy,
      to: r.users.id,
    }),
    senderBy: r.one.users({
      from: r.inventoryRequisitions.sentBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.inventoryRequisitions.approvedBy,
      to: r.users.id,
    }),
    rejecterBy: r.one.users({
      from: r.inventoryRequisitions.rejectedBy,
      to: r.users.id,
    }),
    issuerBy: r.one.users({
      from: r.inventoryRequisitions.issuedBy,
      to: r.users.id,
    }),
    items: r.many.inventoryRequisitionItems(),
  },
  inventoryTransactions: {
    item: r.one.items({
      from: r.inventoryTransactions.itemId,
      to: r.items.id,
      optional: false,
    }),
    orderItem: r.one.orderItems({
      from: r.inventoryTransactions.orderItemId,
      to: r.orderItems.id,
    }),
    creatorBy: r.one.users({
      from: r.inventoryTransactions.createdBy,
      to: r.users.id,
    }),
  },
  outboundOrderItems: {
    outboundOrder: r.one.outboundOrders({
      from: r.outboundOrderItems.outboundOrderId,
      to: r.outboundOrders.id,
      optional: false,
    }),
    orderItem: r.one.orderItems({
      from: r.outboundOrderItems.orderItemId,
      to: r.orderItems.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.outboundOrderItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    productionJob: r.one.productionJobs({
      from: r.outboundOrderItems.productionJobId,
      to: r.productionJobs.id,
    }),
  },
  outboundOrders: {
    partner: r.one.businessPartners({
      from: r.outboundOrders.partnerId,
      to: r.businessPartners.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.outboundOrders.createdBy,
      to: r.users.id,
    }),
    senderBy: r.one.users({
      from: r.outboundOrders.sentBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.outboundOrders.approvedBy,
      to: r.users.id,
    }),
    rejecterBy: r.one.users({
      from: r.outboundOrders.rejectedBy,
      to: r.users.id,
    }),
    invoicerBy: r.one.users({
      from: r.outboundOrders.invoicedBy,
      to: r.users.id,
    }),
    items: r.many.outboundOrderItems(),
  },
  outsourcingOrderItems: {
    outsourcingOrder: r.one.outsourcingOrders({
      from: r.outsourcingOrderItems.outsourcingOrderId,
      to: r.outsourcingOrders.id,
      optional: false,
    }),
    productionJob: r.one.productionJobs({
      from: r.outsourcingOrderItems.productionJobId,
      to: r.productionJobs.id,
    }),
    productionJobOperation: r.one.productionJobOperations({
      from: r.outsourcingOrderItems.productionJobOperationId,
      to: r.productionJobOperations.id,
    }),
    operation: r.one.operations({
      from: r.outsourcingOrderItems.operationId,
      to: r.operations.id,
    }),
    productionJobBomItem: r.one.productionJobBomItems({
      from: r.outsourcingOrderItems.productionJobBomItemId,
      to: r.productionJobBomItems.id,
    }),
    item: r.one.items({
      from: r.outsourcingOrderItems.itemId,
      to: r.items.id,
    }),
    receiptItems: r.many.outsourcingReceiptItems(),
  },
  outsourcingOrders: {
    supplier: r.one.suppliers({
      from: r.outsourcingOrders.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.outsourcingOrders.createdBy,
      to: r.users.id,
    }),
    posterBy: r.one.users({
      from: r.outsourcingOrders.postedBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.outsourcingOrders.approvedBy,
      to: r.users.id,
    }),
    rejecterBy: r.one.users({
      from: r.outsourcingOrders.rejectedBy,
      to: r.users.id,
    }),
    items: r.many.outsourcingOrderItems(),
  },
  outsourcingReceiptItems: {
    outsourcingReceipt: r.one.outsourcingReceipts({
      from: r.outsourcingReceiptItems.outsourcingReceiptId,
      to: r.outsourcingReceipts.id,
      optional: false,
    }),
    outsourcingOrderItem: r.one.outsourcingOrderItems({
      from: r.outsourcingReceiptItems.outsourcingOrderItemId,
      to: r.outsourcingOrderItems.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.outsourcingReceiptItems.itemId,
      to: r.items.id,
    }),
  },
  outsourcingReceipts: {
    supplier: r.one.suppliers({
      from: r.outsourcingReceipts.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.outsourcingReceipts.createdBy,
      to: r.users.id,
    }),
    posterBy: r.one.users({
      from: r.outsourcingReceipts.postedBy,
      to: r.users.id,
    }),
    items: r.many.outsourcingReceiptItems(),
  },
  supplierReturnFiles: {
    supplierReturn: r.one.supplierReturns({
      from: r.supplierReturnFiles.supplierReturnId,
      to: r.supplierReturns.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.supplierReturnFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  supplierReturns: {
    supplier: r.one.suppliers({
      from: r.supplierReturns.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.supplierReturns.itemId,
      to: r.items.id,
    }),
    purchaseOrder: r.one.purchaseOrders({
      from: r.supplierReturns.purchaseOrderId,
      to: r.purchaseOrders.id,
    }),
    inventoryReceipt: r.one.inventoryReceipts({
      from: r.supplierReturns.inventoryReceiptId,
      to: r.inventoryReceipts.id,
    }),
    outsourcingReceipt: r.one.outsourcingReceipts({
      from: r.supplierReturns.outsourcingReceiptId,
      to: r.outsourcingReceipts.id,
    }),
    outsourcingReceiptItem: r.one.outsourcingReceiptItems({
      from: r.supplierReturns.outsourcingReceiptItemId,
      to: r.outsourcingReceiptItems.id,
    }),
    qualityInspection: r.one.qualityInspections({
      from: r.supplierReturns.qualityInspectionId,
      to: r.qualityInspections.id,
    }),
    qualityInspectionResult: r.one.qualityInspectionResults({
      from: r.supplierReturns.qualityInspectionResultId,
      to: r.qualityInspectionResults.id,
    }),
    creatorBy: r.one.users({
      from: r.supplierReturns.createdBy,
      to: r.users.id,
    }),
    posterBy: r.one.users({
      from: r.supplierReturns.postedBy,
      to: r.users.id,
    }),
    files: r.many.supplierReturnFiles(),
  },
}));
