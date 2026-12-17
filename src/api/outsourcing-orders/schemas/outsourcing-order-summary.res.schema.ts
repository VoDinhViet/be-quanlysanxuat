import { z } from 'zod';

export const outsourcingOrderSummaryResSchema = z.object({
  status: z.string().optional(),
  supplierId: z.string().optional(),
  supplierName: z.string().optional(),
  orderCount: z.coerce.number(),
});

export type OutsourcingOrderSummaryRes = z.infer<
  typeof outsourcingOrderSummaryResSchema
>;
