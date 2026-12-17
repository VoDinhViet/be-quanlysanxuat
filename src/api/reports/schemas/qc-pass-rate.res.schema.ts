import { z } from 'zod';

export const qcPassRateResSchema = z.object({
  date: z.coerce.date(),
  iqcPassRate: z.coerce.number().nullable(),
  oqcPassRate: z.coerce.number().nullable(),
});

export type QcPassRateRes = z.infer<typeof qcPassRateResSchema>;
