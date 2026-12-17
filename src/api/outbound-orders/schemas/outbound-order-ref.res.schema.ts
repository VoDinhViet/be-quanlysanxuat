import { z } from 'zod';

export const outboundOrderRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
});

export type OutboundOrderRefRes = z.infer<typeof outboundOrderRefResSchema>;
