import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';

export const orderFileResSchema = z.object({
  id: z.string(),
  file: fileResSchema,
});

export type OrderFileRes = z.infer<typeof orderFileResSchema>;
