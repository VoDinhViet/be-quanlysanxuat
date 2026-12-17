import { z } from 'zod';

import { SupplierStatus } from '../../../database/schemas/index.js';

export const exportSuppliersReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  status: z.enum(SupplierStatus).optional(),
  supplierGroupId: z.uuid().optional().describe('Filter by supplier group id'),
  countryId: z.uuid().optional().describe('Filter by country id'),
});

export type ExportSuppliersReq = z.infer<typeof exportSuppliersReqSchema>;
