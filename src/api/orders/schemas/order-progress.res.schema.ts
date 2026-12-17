import { z } from 'zod';

export const orderProgressResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partnerName: z.string(),
  status: z.string(),
  dueDate: z.string().nullable(),
  jobCount: z.coerce.number(),
  completedJobCount: z.coerce.number(),
});

export type OrderProgressRes = z.infer<typeof orderProgressResSchema>;
