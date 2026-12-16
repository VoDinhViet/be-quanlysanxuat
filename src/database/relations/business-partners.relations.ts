import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const businessPartnersRelations = defineRelationsPart(schema, (r) => ({
  partnerPeople: {
    partner: r.one.businessPartners({
      from: r.partnerPeople.partnerId,
      to: r.businessPartners.id,
      optional: false,
    }),
  },
  businessPartners: {
    group: r.one.partnerGroups({
      from: r.businessPartners.partnerGroupId,
      to: r.partnerGroups.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.businessPartners.createdBy,
      to: r.users.id,
    }),
    people: r.many.partnerPeople(),
  },
}));
