import { z } from 'zod';

export const supplyStatusResSchema = z.object({
  shortages: z.array(
    z.object({
      itemId: z.string(),
      code: z.string(),
      name: z.string(),
      unitName: z.string(),
      requiredQuantity: z.number(),
      issuedQuantity: z.number(),
      missingQuantity: z.number(),
    }),
  ),
});

export type SupplyStatusRes = z.infer<typeof supplyStatusResSchema>;
