import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const qualityRelations = defineRelationsPart(schema, (r) => ({
  ncrCostLines: {
    ncr: r.one.ncrs({
      from: r.ncrCostLines.ncrId,
      to: r.ncrs.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.ncrCostLines.itemId,
      to: r.items.id,
    }),
  },
  ncrFiles: {
    ncr: r.one.ncrs({
      from: r.ncrFiles.ncrId,
      to: r.ncrs.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.ncrFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  ncrLogs: {
    ncr: r.one.ncrs({
      from: r.ncrLogs.ncrId,
      to: r.ncrs.id,
      optional: false,
    }),
    performerBy: r.one.users({
      from: r.ncrLogs.performedBy,
      to: r.users.id,
    }),
  },
  ncrs: {
    logs: r.many.ncrLogs(),
    costLines: r.many.ncrCostLines(),
    files: r.many.ncrFiles(),
    productionOrders: r.many.productionOrders({
      from: r.ncrs.id,
      to: r.productionOrders.ncrId,
    }),
    qualityInspection: r.one.qualityInspections({
      from: r.ncrs.qualityInspectionId,
      to: r.qualityInspections.id,
    }),
    productionJob: r.one.productionJobs({
      from: r.ncrs.productionJobId,
      to: r.productionJobs.id,
    }),
    productionJobOperation: r.one.productionJobOperations({
      from: r.ncrs.productionJobOperationId,
      to: r.productionJobOperations.id,
    }),
    item: r.one.items({
      from: r.ncrs.itemId,
      to: r.items.id,
      optional: false,
    }),
    partner: r.one.businessPartners({
      from: r.ncrs.partnerId,
      to: r.businessPartners.id,
    }),
    order: r.one.orders({
      from: r.ncrs.orderId,
      to: r.orders.id,
    }),
    department: r.one.departments({
      from: r.ncrs.departmentId,
      to: r.departments.id,
    }),
    creatorBy: r.one.users({
      from: r.ncrs.createdBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.ncrs.approvedBy,
      to: r.users.id,
    }),
  },
  qualityInspectionEvidences: {
    result: r.one.qualityInspectionResults({
      from: r.qualityInspectionEvidences.qualityInspectionResultId,
      to: r.qualityInspectionResults.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.qualityInspectionEvidences.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  qualityInspectionResults: {
    inspection: r.one.qualityInspections({
      from: r.qualityInspectionResults.qualityInspectionId,
      to: r.qualityInspections.id,
      optional: false,
    }),
    evidences: r.many.qualityInspectionEvidences(),
    inspectorBy: r.one.users({
      from: r.qualityInspectionResults.inspectedBy,
      to: r.users.id,
    }),
  },
  qualityInspections: {
    // Không có quan hệ tới chứng từ nguồn (`inventoryReceipt`/`outsourcingReceiptItem`): origin là polymorphic
    // (`originType`/`originId`), service tự join theo `originType` khi cần.
    purchaseOrder: r.one.purchaseOrders({
      from: r.qualityInspections.purchaseOrderId,
      to: r.purchaseOrders.id,
    }),
    supplier: r.one.suppliers({
      from: r.qualityInspections.supplierId,
      to: r.suppliers.id,
    }),
    partner: r.one.businessPartners({
      from: r.qualityInspections.partnerId,
      to: r.businessPartners.id,
    }),
    productionJob: r.one.productionJobs({
      from: r.qualityInspections.productionJobId,
      to: r.productionJobs.id,
    }),
    productionJobOperation: r.one.productionJobOperations({
      from: r.qualityInspections.productionJobOperationId,
      to: r.productionJobOperations.id,
    }),
    item: r.one.items({
      from: r.qualityInspections.itemId,
      to: r.items.id,
    }),
    creatorBy: r.one.users({
      from: r.qualityInspections.createdBy,
      to: r.users.id,
    }),
    inspectorBy: r.one.users({
      from: r.qualityInspections.inspectedBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.qualityInspections.approvedBy,
      to: r.users.id,
    }),
    results: r.many.qualityInspectionResults(),
  },
}));
