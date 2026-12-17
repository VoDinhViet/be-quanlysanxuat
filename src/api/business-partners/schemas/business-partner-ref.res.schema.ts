import { z } from 'zod';

import { businessPartnerResSchema } from './business-partner.res.schema.js';

export const businessPartnerRefResSchema = businessPartnerResSchema.pick({
  id: true,
  code: true,
  name: true,
});

export type BusinessPartnerRefRes = z.infer<typeof businessPartnerRefResSchema>;
