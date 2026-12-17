import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { SupplierStatus } from '../../../database/schemas/index.js';

export const getSuppliersReqSchema = pageOptionsSchema.extend({
  status: z.enum(SupplierStatus).optional(),
  supplierGroupId: z.uuid().optional().describe('Filter by supplier group id'),
  countryId: z.uuid().optional().describe('Filter by country id'),
});

export type GetSuppliersReq = z.infer<typeof getSuppliersReqSchema>;
