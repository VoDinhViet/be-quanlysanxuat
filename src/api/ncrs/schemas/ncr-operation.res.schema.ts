import { z } from 'zod';

export const ncrOperationResSchema = z.object({
  operationId: z.string(),
  code: z.string(),
  name: z.string(),
});

export type NcrOperationRes = z.infer<typeof ncrOperationResSchema>;
