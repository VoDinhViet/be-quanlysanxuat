import { z } from 'zod';

export const stockRankingResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  quantity: z.coerce.number(),
  minStock: z.coerce.number(),
});

export type StockRankingRes = z.infer<typeof stockRankingResSchema>;
