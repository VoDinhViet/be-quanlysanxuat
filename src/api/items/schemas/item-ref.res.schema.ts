import { z } from 'zod';

export const itemRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
});

export type ItemRefRes = z.infer<typeof itemRefResSchema>;
