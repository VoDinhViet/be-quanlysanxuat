import { z } from 'zod';

export const iqcInspectionRateResSchema = z.object({
  day: z.string().optional(),
  supplierName: z.string().optional(),
  decision: z.string().nullable(),
  inspectionCount: z.coerce.number(),
});

export type IqcInspectionRateRes = z.infer<typeof iqcInspectionRateResSchema>;
