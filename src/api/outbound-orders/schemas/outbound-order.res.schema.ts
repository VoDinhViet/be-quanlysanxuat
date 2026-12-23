import { z } from 'zod';

import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { outboundOrderIssueRefResSchema } from './outbound-order-issue-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const outboundOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partner: businessPartnerRefResSchema,
  fulfillmentDate: z.coerce.date(),
  fulfillmentType: z.enum(FulfillmentType),
  status: z.enum(OutboundOrderStatus),
  note: z.string().nullable(),
  deliveryAddress: z.string().nullable(),
  receiverName: z.string().nullable(),
  receiverPhone: z.string().nullable(),
  vehicle: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
  senderBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  rejecterBy: userRefResSchema.nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
  invoiceStatus: z.enum(OutboundOrderInvoiceStatus),
  invoiceNo: z.string().nullable(),
  invoiceDate: z.coerce.date().nullable(),
  invoicerBy: userRefResSchema.nullable(),
  invoicedAt: z.coerce.date().nullable(),
  inventoryIssue: outboundOrderIssueRefResSchema.nullable(),
  blockedReason: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type OutboundOrderRes = z.infer<typeof outboundOrderResSchema>;
