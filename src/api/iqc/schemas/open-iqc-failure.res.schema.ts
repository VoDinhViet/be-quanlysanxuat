import { z } from 'zod';

export const openIqcFailureResSchema = z.object({
  id: z.string(),
  inspectionNo: z.string(),
  inspectionType: z.string(),
  itemCode: z.string().nullable(),
  quantity: z.coerce.number(),
  status: z.string(),
  ageDays: z.coerce.number(),
});

export type OpenIqcFailureRes = z.infer<typeof openIqcFailureResSchema>;
