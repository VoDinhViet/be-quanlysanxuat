import { z } from 'zod';

export const stuckPurchaseRequestResSchema = z.object({
  id: z.string(),
  code: z.string(),
  neededDate: z.string(),
  daysOverdue: z.coerce.number(),
  unorderedLineCount: z.coerce.number(),
  unorderedQuantity: z.coerce.number(),
});

export type StuckPurchaseRequestRes = z.infer<
  typeof stuckPurchaseRequestResSchema
>;
