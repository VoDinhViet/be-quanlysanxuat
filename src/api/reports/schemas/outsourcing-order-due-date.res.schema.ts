import { z } from 'zod';

export const outsourcingOrderDueDateResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplierName: z.string(),
  expectedReturnDate: z.coerce.date(),
});

export type OutsourcingOrderDueDateRes = z.infer<
  typeof outsourcingOrderDueDateResSchema
>;
