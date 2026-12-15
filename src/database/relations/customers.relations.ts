import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const customersRelations = defineRelationsPart(schema, (r) => ({
  customerContacts: {
    customer: r.one.customers({
      from: r.customerContacts.customerId,
      to: r.customers.id,
      optional: false,
    }),
  },
  customers: {
    group: r.one.customerGroups({
      from: r.customers.customerGroupId,
      to: r.customerGroups.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.customers.createdBy,
      to: r.users.id,
    }),
    contacts: r.many.customerContacts(),
  },
}));
