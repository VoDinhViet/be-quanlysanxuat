import { z } from 'zod';

import { PaymentMethod, PaymentTerm } from '../../../database/schemas/index.js';

export const supplierPaymentResSchema = z.object({
  bankName: z.string().nullable(),
  bankAccountNumber: z.string().nullable(),
  bankAccountHolder: z.string().nullable(),
  bankBranch: z.string().nullable(),
  defaultPaymentMethod: z.enum(PaymentMethod).nullable(),
  defaultPaymentTerm: z.enum(PaymentTerm).nullable(),
  creditLimit: z.coerce.number().nullable(),
  creditLimitStartDate: z.coerce.date().nullable(),
});

export type SupplierPaymentRes = z.infer<typeof supplierPaymentResSchema>;
