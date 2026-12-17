import { z } from 'zod';

export const reportStatsResSchema = z.object({
  runningOrders: z.coerce.number(),
  runningOrdersTrendPercent: z.coerce.number().nullable(),
  orderDueDate: z.coerce.number(),
  orderDueDateTrendCount: z.coerce.number().nullable(),
  upcomingDueOrders: z.coerce.number(),
  upcomingDueWindowDays: z.coerce.number().nullable(),
  runningJobs: z.coerce.number(),
  runningJobsTrendCount: z.coerce.number().nullable(),
  jobsWaitingQc: z.coerce.number(),
  jobsWaitingQcTrendCount: z.coerce.number().nullable(),
});

export type ReportStatsRes = z.infer<typeof reportStatsResSchema>;
