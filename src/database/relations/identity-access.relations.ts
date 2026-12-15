import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const identityAccessRelations = defineRelationsPart(schema, (r) => ({
  credentials: {
    role: r.one.roles({
      from: r.credentials.roleId,
      to: r.roles.id,
    }),
    user: r.one.users({
      from: r.credentials.userId,
      to: r.users.id,
      optional: false,
    }),
  },
  users: {
    department: r.one.departments({
      from: r.users.departmentId,
      to: r.departments.id,
      optional: false,
    }),
    position: r.one.positions({
      from: r.users.positionId,
      to: r.positions.id,
      optional: false,
    }),
    creatorBy: r.one.users({
      from: r.users.createdBy,
      to: r.users.id,
    }),
    avatarFile: r.one.files({
      from: r.users.avatarFileId,
      to: r.files.id,
    }),
    credential: r.one.credentials({
      from: r.users.id,
      to: r.credentials.userId,
      optional: false,
    }),
  },
}));
