import { z } from 'zod';

export const holdDraftFilesResSchema = z.object({
  expiresAt: z.coerce.date(),
  missingFileIds: z.array(z.string()),
});

export type HoldDraftFilesRes = z.infer<typeof holdDraftFilesResSchema>;
