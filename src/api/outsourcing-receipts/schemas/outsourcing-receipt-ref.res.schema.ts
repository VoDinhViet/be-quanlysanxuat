import { z } from 'zod';

import { OutsourcingReceiptStatus } from '../../../database/schemas/index.js';

export const outsourcingReceiptRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(OutsourcingReceiptStatus),
  receiptDate: z.coerce.date(),
  requiresIqc: z.boolean(),
});

export type OutsourcingReceiptRefRes = z.infer<
  typeof outsourcingReceiptRefResSchema
>;
