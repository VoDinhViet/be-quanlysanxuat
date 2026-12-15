import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const coreRelations = defineRelationsPart(schema, (r) => ({
  files: {
    uploaderBy: r.one.users({
      from: r.files.uploadedBy,
      to: r.users.id,
    }),
  },
  operationAssignments: {
    operation: r.one.operations({
      from: r.operationAssignments.operationId,
      to: r.operations.id,
      optional: false,
    }),
    user: r.one.users({
      from: r.operationAssignments.userId,
      to: r.users.id,
      optional: false,
    }),
  },
  operations: {
    creatorBy: r.one.users({
      from: r.operations.createdBy,
      to: r.users.id,
    }),
    assignments: r.many.operationAssignments(),
  },
  positions: {
    department: r.one.departments({
      from: r.positions.departmentId,
      to: r.departments.id,
      optional: false,
    }),
  },
}));
