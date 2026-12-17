import { z } from 'zod';

export const productionJobItemSummaryResSchema = z.object({
  itemId: z.string(),
  itemCode: z.string(),
  itemName: z.string(),
  jobCount: z.coerce.number(),
});

export type ProductionJobItemSummaryRes = z.infer<
  typeof productionJobItemSummaryResSchema
>;
