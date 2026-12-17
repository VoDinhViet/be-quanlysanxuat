import { z } from 'zod';

export const orderStatsResSchema = z.object({
  totalOrders: z.coerce.number(),
  totalOrdersTrendPercent: z.coerce.number().nullable(),
  totalValue: z.coerce.number(),
  totalValueTrendPercent: z.coerce.number().nullable(),
  completedValue: z.coerce.number(),
  completedValuePercentOfTotal: z.coerce.number(),
  inProgress: z.coerce.number(),
  inProgressPercentOfTotal: z.coerce.number(),
  expired: z.coerce.number(),
  expiredTrendCount: z.coerce.number(),
  completed: z.coerce.number(),
  completedPercentOfTotal: z.coerce.number(),
});

export type OrderStatsRes = z.infer<typeof orderStatsResSchema>;
