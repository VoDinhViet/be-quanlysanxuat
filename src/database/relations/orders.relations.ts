import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const ordersRelations = defineRelationsPart(schema, (r) => ({
  orderFiles: {
    order: r.one.orders({
      from: r.orderFiles.orderId,
      to: r.orders.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.orderFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  orderItems: {
    order: r.one.orders({
      from: r.orderItems.orderId,
      to: r.orders.id,
      optional: false,
    }),
    item: r.one.items({
      from: r.orderItems.itemId,
      to: r.items.id,
      optional: false,
    }),
  },
  orders: {
    partner: r.one.businessPartners({
      from: r.orders.partnerId,
      to: r.businessPartners.id,
    }),
    partnerPerson: r.one.partnerPeople({
      from: r.orders.partnerPersonId,
      to: r.partnerPeople.id,
    }),
    assignedUser: r.one.users({
      from: r.orders.assignedUserId,
      to: r.users.id,
    }),
    creatorBy: r.one.users({
      from: r.orders.createdBy,
      to: r.users.id,
    }),
    approverBy: r.one.users({
      from: r.orders.approvedBy,
      to: r.users.id,
    }),
    rejecterBy: r.one.users({
      from: r.orders.rejectedBy,
      to: r.users.id,
    }),
    items: r.many.orderItems(),
    files: r.many.orderFiles(),
  },
}));
