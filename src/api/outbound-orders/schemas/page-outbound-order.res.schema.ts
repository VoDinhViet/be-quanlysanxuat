import { z } from 'zod';

import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pageOutboundOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partner: businessPartnerRefResSchema,
  fulfillmentDate: z.coerce.date(),
  fulfillmentType: z.enum(FulfillmentType),
  status: z.enum(OutboundOrderStatus),
  orderCodes: z.array(z.string()),
  buyerPoNos: z.array(z.string()),
  totalQuantity: z.coerce.number(),
  note: z.string().nullable(),
  invoiceStatus: z.enum(OutboundOrderInvoiceStatus),
  invoiceNo: z.string().nullable(),
  invoiceDate: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PageOutboundOrderRes = z.infer<typeof pageOutboundOrderResSchema>;
