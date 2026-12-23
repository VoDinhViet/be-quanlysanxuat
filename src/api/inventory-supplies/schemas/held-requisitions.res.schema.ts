import { z } from 'zod';

import { heldRequisitionResSchema } from './held-requisition.res.schema.js';

export const heldRequisitionsResSchema = z.object({
  data: z.array(heldRequisitionResSchema),
  pagination: z.object({
    limit: z.number(),
    currentPage: z.number(),
    nextPage: z.number().optional(),
    previousPage: z.number().optional(),
    totalRecords: z.number(),
    totalPages: z.number(),
  }),
  totalQuantity: z.coerce.number(),
});

export type HeldRequisitionsRes = z.infer<typeof heldRequisitionsResSchema>;
