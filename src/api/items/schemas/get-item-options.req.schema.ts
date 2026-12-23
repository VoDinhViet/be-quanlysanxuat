import { z } from 'zod';

import { ItemType } from '../../../database/schemas/index.js';

export const getItemOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
  type: z.enum(ItemType).optional(),
});

export type GetItemOptionsReq = z.infer<typeof getItemOptionsReqSchema>;
