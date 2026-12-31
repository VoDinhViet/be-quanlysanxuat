import { z } from 'zod';

import {
  Currency,
  OrderDiscountType,
  OrderStatus,
  PaymentTerm,
} from '../../../database/schemas/index.js';
import { businessPartnerBaseResSchema } from '../../business-partners/schemas/business-partner-base.res.schema.js';
import { partnerPersonResSchema } from '../../business-partners/schemas/partner-person.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { orderFileResSchema } from './order-file.res.schema.js';

export const orderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partner: businessPartnerBaseResSchema.nullable(),
  partnerPerson: partnerPersonResSchema.nullable(),
  orderDate: z.coerce.date(),
  dueDate: z.coerce.date().nullable(),
  buyerPoNo: z.string().nullable(),
  consigneeAddress: z.string().nullable(),
  paymentTerm: z.enum(PaymentTerm).nullable(),
  currency: z.enum(Currency),
  exchangeRate: z.coerce.number(),
  status: z.enum(OrderStatus),
  approvedAt: z.coerce.date().nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
  completedAt: z.coerce.date().nullable(),
  completionReason: z.string().nullable(),
  subtotal: z.coerce.number(),
  discountType: z.enum(OrderDiscountType),
  discountValue: z.coerce.number(),
  discountAmount: z.coerce.number(),
  vatPercent: z.coerce.number(),
  vatAmount: z.coerce.number(),
  shippingFee: z.coerce.number(),
  total: z.coerce.number(),
  note: z.string().nullable(),
  internalNote: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  assignedUser: userRefResSchema.nullable(),
  approverBy: userRefResSchema.nullable(),
  rejecterBy: userRefResSchema.nullable(),
  creatorBy: userRefResSchema.nullable(),
  totalVnd: z.coerce.number(),
  expired: z.boolean(),
  files: z.array(orderFileResSchema),
  isProductionCompleted: z.boolean(),
});

export type OrderRes = z.infer<typeof orderResSchema>;
