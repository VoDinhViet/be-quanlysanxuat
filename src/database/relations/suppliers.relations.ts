import { defineRelationsPart } from 'drizzle-orm';

import * as schema from '../schemas/index.js';

export const suppliersRelations = defineRelationsPart(schema, (r) => ({
  supplierFiles: {
    supplier: r.one.suppliers({
      from: r.supplierFiles.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.supplierFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  supplierPaymentInfo: {
    supplier: r.one.suppliers({
      from: r.supplierPaymentInfo.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
  },
  supplierRepresentatives: {
    supplier: r.one.suppliers({
      from: r.supplierRepresentatives.supplierId,
      to: r.suppliers.id,
      optional: false,
    }),
  },
  suppliers: {
    group: r.one.supplierGroups({
      from: r.suppliers.supplierGroupId,
      to: r.supplierGroups.id,
    }),
    country: r.one.countries({
      from: r.suppliers.countryId,
      to: r.countries.id,
    }),
    creatorBy: r.one.users({
      from: r.suppliers.createdBy,
      to: r.users.id,
    }),
    logoFile: r.one.files({
      from: r.suppliers.logoFileId,
      to: r.files.id,
    }),
    files: r.many.supplierFiles(),
    representatives: r.many.supplierRepresentatives(),
    payment: r.one.supplierPaymentInfo({
      from: r.suppliers.id,
      to: r.supplierPaymentInfo.supplierId,
      optional: false,
    }),
  },
}));
