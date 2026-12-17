import { z } from 'zod';

import { PaymentMethod, PaymentTerm } from '../../../database/schemas/index.js';

export const supplierPaymentReqSchema = z.object({
  bankName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Bank name'),
  bankAccountNumber: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .nullable()
    .optional()
    .describe('Bank account number'),
  bankAccountHolder: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Bank account holder'),
  bankBranch: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Bank branch'),
  defaultPaymentMethod: z.enum(PaymentMethod).nullable().optional(),
  defaultPaymentTerm: z.enum(PaymentTerm).nullable().optional(),
  creditLimit: z
    .number()
    .int()
    .min(0)
    .nullable()
    .optional()
    .describe('Credit limit (VND)'),
  creditLimitStartDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .nullable()
    .optional()
    .describe('Credit limit start date'),
});
