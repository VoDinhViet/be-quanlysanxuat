import { z } from 'zod';

import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const productionJobNoteResSchema = z.object({
  id: z.string(),
  content: z.string(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type ProductionJobNoteRes = z.infer<typeof productionJobNoteResSchema>;
