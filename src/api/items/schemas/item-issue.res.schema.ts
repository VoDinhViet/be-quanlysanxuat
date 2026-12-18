import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const itemIssueResSchema = z.object({
  itemId: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
  unit: unitRefResSchema,
  image: fileResSchema.nullable(),
  purchasedQty: z.coerce.number(),
  partnerSuppliedQty: z.coerce.number(),
  requiredQty: z.coerce
    .number()
    .describe('Tổng = purchasedQty + partnerSuppliedQty'),
});

export type ItemIssueRes = z.infer<typeof itemIssueResSchema>;
