import { z } from 'zod';

export const orderTopValueResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partnerName: z.string(),
  status: z.string(),
  dueDate: z.string().nullable(),
  totalValue: z.coerce.number(),
});

export type OrderTopValueRes = z.infer<typeof orderTopValueResSchema>;
