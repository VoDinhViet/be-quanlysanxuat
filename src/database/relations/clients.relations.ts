import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas';

export const clientsRelations = defineRelationsPart(schema, (r) => ({
  clientContacts: {
    client: r.one.clients({
      from: r.clientContacts.clientId,
      to: r.clients.id,
      optional: false,
    }),
  },
  clients: {
    group: r.one.clientGroups({
      from: r.clients.clientGroupId,
      to: r.clientGroups.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.clients.createdBy,
      to: r.users.id,
    }),
    contacts: r.many.clientContacts(),
  },
}));
