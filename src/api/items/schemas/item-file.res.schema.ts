import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';

export const itemFileResSchema = z.object({
  id: z.string(),
  file: fileResSchema,
});

export type ItemFileRes = z.infer<typeof itemFileResSchema>;
