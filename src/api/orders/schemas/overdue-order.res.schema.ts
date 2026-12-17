import { z } from 'zod';

export const overdueOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partnerName: z.string(),
  status: z.string(),
  dueDate: z.string(),
});

export type OverdueOrderRes = z.infer<typeof overdueOrderResSchema>;
