import { z } from 'zod';

import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { businessPartnerBaseResSchema } from './business-partner-base.res.schema.js';
import { partnerPersonResSchema } from './partner-person.res.schema.js';
import { partnerGroupRefResSchema } from './partner-group-ref.res.schema.js';

export const businessPartnerResSchema = businessPartnerBaseResSchema.extend({
  group: partnerGroupRefResSchema,
  people: z.array(partnerPersonResSchema),
  creatorBy: userRefResSchema.nullable(),
});

export type BusinessPartnerRes = z.infer<typeof businessPartnerResSchema>;
