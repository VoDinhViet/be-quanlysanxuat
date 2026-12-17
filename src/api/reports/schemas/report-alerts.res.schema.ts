import { z } from 'zod';

export const reportAlertsResSchema = z.object({
  jobDueDate: z.coerce.number(),
  outsourcingOrderDueDate: z.coerce.number(),
  upcomingDeliveries: z.coerce.number(),
});

export type ReportAlertsRes = z.infer<typeof reportAlertsResSchema>;
