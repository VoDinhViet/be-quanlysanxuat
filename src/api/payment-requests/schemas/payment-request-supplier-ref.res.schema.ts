import { z } from 'zod';

import { supplierBaseResSchema } from '../../suppliers/schemas/supplier.res.schema.js';

export const paymentRequestSupplierRefResSchema = supplierBaseResSchema.pick({
  id: true,
  code: true,
  name: true,
  address: true,
  phoneNumber: true,
  email: true,
});

export type PaymentRequestSupplierRefRes = z.infer<
  typeof paymentRequestSupplierRefResSchema
>;
