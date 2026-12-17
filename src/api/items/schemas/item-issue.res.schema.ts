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
  requiredQty: z.coerce.number(),
});

export type ItemIssueRes = z.infer<typeof itemIssueResSchema>;
