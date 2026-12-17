import { z } from 'zod';

import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { outboundOrderRefResSchema } from './outbound-order-ref.res.schema.js';

export const outboundOrderBusinessPartnerRefResSchema =
  outboundOrderRefResSchema.extend({
    partner: businessPartnerRefResSchema,
  });

export type OutboundOrderBusinessPartnerRefRes = z.infer<
  typeof outboundOrderBusinessPartnerRefResSchema
>;
