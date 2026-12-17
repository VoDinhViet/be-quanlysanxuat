import { z } from 'zod';

// Khai độc lập, không `pick` từ `itemResSchema`, vì `itemResSchema` lồng chính tham chiếu này.
export const itemRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
});

export type ItemRefRes = z.infer<typeof itemRefResSchema>;
