import { z } from 'zod';

import { QualityEvidenceKind } from '../../../database/schemas/index.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';

export const qcFileResSchema = z.object({
  id: z.string(),
  kind: z.enum(QualityEvidenceKind),
  file: fileResSchema,
});

export type QcFileRes = z.infer<typeof qcFileResSchema>;
