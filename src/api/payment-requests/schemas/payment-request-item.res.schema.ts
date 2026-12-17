import { z } from 'zod';

export const paymentRequestItemResSchema = z.object({
  id: z.string(),
  supplyCode: z.string(),
  supplyName: z.string(),
  unit: z.string(),
  orderedQty: z.coerce.number(),
  receivedQty: z.coerce.number(),
  quotationUnit: z.string().nullable(),
  orderedQuotationQty: z.coerce.number().nullable(),
  receivedQuotationQty: z.coerce.number().nullable(),
  unitPrice: z.coerce.number(),
  lineTotal: z.coerce.number(),
  vatPercent: z.coerce.number(),
  vatAmount: z.coerce.number(),
  amountWithVat: z.coerce.number(),
});

export type PaymentRequestItemRes = z.infer<typeof paymentRequestItemResSchema>;
