import { z } from 'zod';

import {
  NcrStatus,
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';

export const ncrRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(NcrStatus),
});

export type NcrRefRes = z.infer<typeof ncrRefResSchema>;

export const ncrOqcRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(QualityInspectionStatus),
  result: z.enum(QualityInspectionDecision).nullable(),
  quantity: z.coerce.number(),
});

export type NcrOqcRefRes = z.infer<typeof ncrOqcRefResSchema>;
