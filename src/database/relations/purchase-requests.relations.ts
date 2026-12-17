import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const purchaseRequestsRelations = defineRelationsPart(schema, (r) => ({
  purchaseRequestItems: {
    purchaseRequest: r.one.purchaseRequests({
      from: r.purchaseRequestItems.purchaseRequestId,
      to: r.purchaseRequests.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.purchaseRequestItems.itemId,
      to: r.items.id,
      optional: false,
    }),
    cancellerBy: r.one.users({
      from: r.purchaseRequestItems.cancelledBy,
      to: r.users.id,
    }),
    quotationAllocations: r.many.purchaseQuotationItemAllocations({
      from: r.purchaseRequestItems.id,
      to: r.purchaseQuotationItemAllocations.purchaseRequestItemId,
    }),
    orderItems: r.many.purchaseOrderItems({
      from: r.purchaseRequestItems.id,
      to: r.purchaseOrderItems.purchaseRequestItemId,
    }),
  },
  purchaseRequests: {
    department: r.one.departments({
      from: r.purchaseRequests.departmentId,
      to: r.departments.id,
      optional: false,
    }),
    productionOrder: r.one.productionOrders({
      from: r.purchaseRequests.productionOrderId,
      to: r.productionOrders.id,
    }),
    productionJob: r.one.productionJobs({
      from: r.purchaseRequests.productionJobId,
      to: r.productionJobs.id,
    }),
    requesterBy: r.one.users({
      from: r.purchaseRequests.createdBy,
      to: r.users.id,
    }),
    senderBy: r.one.users({
      from: r.purchaseRequests.sentBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.purchaseRequests.approvedBy,
      to: r.users.id,
    }),
    rejecterBy: r.one.users({
      from: r.purchaseRequests.rejectedBy,
      to: r.users.id,
    }),
    archiverBy: r.one.users({
      from: r.purchaseRequests.archivedBy,
      to: r.users.id,
    }),
    items: r.many.purchaseRequestItems(),
  },
}));
