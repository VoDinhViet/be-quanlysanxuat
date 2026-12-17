import { z } from 'zod';

export const overdueOutsourcingOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplierName: z.string(),
  expectedReturnDate: z.string(),
  daysOverdue: z.coerce.number(),
  status: z.string(),
});

export type OverdueOutsourcingOrderRes = z.infer<
  typeof overdueOutsourcingOrderResSchema
>;
