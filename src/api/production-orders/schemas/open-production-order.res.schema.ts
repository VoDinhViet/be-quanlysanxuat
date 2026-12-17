import { z } from 'zod';

export const openProductionOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  orderCode: z.string(),
  status: z.string(),
});

export type OpenProductionOrderRes = z.infer<
  typeof openProductionOrderResSchema
>;
