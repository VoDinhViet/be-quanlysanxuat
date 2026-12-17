import { z } from 'zod';

export const updateItemUnitReqSchema = z.object({
  conversionFactor: z
    .number()
    .positive()
    .describe('1 đơn vị này = bao nhiêu đơn vị gốc của item'),
});

export type UpdateItemUnitReq = z.infer<typeof updateItemUnitReqSchema>;
