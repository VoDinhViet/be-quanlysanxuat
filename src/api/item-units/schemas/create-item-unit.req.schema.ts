import { z } from 'zod';

export const createItemUnitReqSchema = z.object({
  unitId: z.uuid().describe('Đơn vị phụ — phải khác đơn vị gốc của item'),
  conversionFactor: z
    .number()
    .positive()
    .describe('1 đơn vị này = bao nhiêu đơn vị gốc của item'),
});

export type CreateItemUnitReq = z.infer<typeof createItemUnitReqSchema>;
