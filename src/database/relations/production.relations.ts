import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const productionRelations = defineRelationsPart(schema, (r) => ({
  productionJobBomItems: {
    productionJob: r.one.productionJobs({
      from: r.productionJobBomItems.productionJobId,
      to: r.productionJobs.id,
      optional: false,
    }),
    imageFile: r.one.files({
      from: r.productionJobBomItems.imageFileId,
      to: r.files.id,
    }),
    operations: r.many.productionJobOperations(),
  },
  productionJobIssues: {
    productionJob: r.one.productionJobs({
      from: r.productionJobIssues.productionJobId,
      to: r.productionJobs.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.productionJobIssues.itemId,
      to: r.items.id,
    }),
    jobItem: r.one.productionJobItems({
      from: r.productionJobIssues.productionJobItemId,
      to: r.productionJobItems.id,
      optional: false,
    }),
    jobUnit: r.one.productionJobUnits({
      from: r.productionJobIssues.productionJobUnitId,
      to: r.productionJobUnits.id,
      optional: false,
    }),
  },
  productionJobItems: {
    item: r.one.items({
      from: r.productionJobItems.itemId,
      to: r.items.id,
      optional: false,
    }),
  },
  productionJobLogs: {
    productionJob: r.one.productionJobs({
      from: r.productionJobLogs.productionJobId,
      to: r.productionJobs.id,
      optional: false,
    }),
    performerBy: r.one.users({
      from: r.productionJobLogs.performedBy,
      to: r.users.id,
    }),
  },
  productionJobNotes: {
    productionJob: r.one.productionJobs({
      from: r.productionJobNotes.productionJobId,
      to: r.productionJobs.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.productionJobNotes.createdBy,
      to: r.users.id,
    }),
  },
  productionJobOperationReportFiles: {
    report: r.one.productionJobOperationReports({
      from: r.productionJobOperationReportFiles.reportId,
      to: r.productionJobOperationReports.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.productionJobOperationReportFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  productionJobOperationReports: {
    productionJobOperation: r.one.productionJobOperations({
      from: r.productionJobOperationReports.productionJobOperationId,
      to: r.productionJobOperations.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.productionJobOperationReports.createdBy,
      to: r.users.id,
    }),
    files: r.many.productionJobOperationReportFiles(),
  },
  productionJobOperations: {
    productionJob: r.one.productionJobs({
      from: r.productionJobOperations.productionJobId,
      to: r.productionJobs.id,
      optional: false,
    }),
    bomItem: r.one.productionJobBomItems({
      from: r.productionJobOperations.productionJobBomItemId,
      to: r.productionJobBomItems.id,
      optional: false,
    }),
    reports: r.many.productionJobOperationReports(),
  },
  productionJobs: {
    productionOrder: r.one.productionOrders({
      from: r.productionJobs.productionOrderId,
      to: r.productionOrders.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.productionJobs.itemId,
      to: r.items.id,
      optional: false,
    }),
    starterBy: r.one.users({
      from: r.productionJobs.startedBy,
      to: r.users.id,
    }),
    operationsApproverBy: r.one.users({
      from: r.productionJobs.operationsApprovedBy,
      to: r.users.id,
    }),
    completerBy: r.one.users({
      from: r.productionJobs.completedBy,
      to: r.users.id,
    }),
    bomItems: r.many.productionJobBomItems(),
    issues: r.many.productionJobIssues(),
    notes: r.many.productionJobNotes(),
    logs: r.many.productionJobLogs(),
  },
  productionJobUnits: {
    unit: r.one.units({
      from: r.productionJobUnits.unitId,
      to: r.units.id,
      optional: false,
    }),
  },
  productionOrderItems: {
    productionOrder: r.one.productionOrders({
      from: r.productionOrderItems.productionOrderId,
      to: r.productionOrders.id,
      optional: false,
    }),
    orderItem: r.one.orderItems({
      from: r.productionOrderItems.orderItemId,
      to: r.orderItems.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.productionOrderItems.itemId,
      to: r.items.id,
      optional: false,
    }),
  },
  productionOrderLogs: {
    productionOrder: r.one.productionOrders({
      from: r.productionOrderLogs.productionOrderId,
      to: r.productionOrders.id,
      optional: false,
    }),
    performerBy: r.one.users({
      from: r.productionOrderLogs.performedBy,
      to: r.users.id,
    }),
  },
  productionOrders: {
    order: r.one.orders({
      from: r.productionOrders.orderId,
      to: r.orders.id,
      optional: false,
    }),
    approverBy: r.one.users({
      from: r.productionOrders.approvedBy,
      to: r.users.id,
    }),
    signedFile: r.one.files({
      from: r.productionOrders.signedFileId,
      to: r.files.id,
    }),
    creatorBy: r.one.users({
      from: r.productionOrders.createdBy,
      to: r.users.id,
    }),
    ncr: r.one.ncrs({
      from: r.productionOrders.ncrId,
      to: r.ncrs.id,
    }),
    items: r.many.productionOrderItems(),
    jobs: r.many.productionJobs(),
    logs: r.many.productionOrderLogs(),
  },
}));
