import { z } from 'zod';

import { TraceStep } from '../traces.constant.js';

export const traceStepResSchema = z.object({
  step: z.enum(TraceStep),
  code: z.string().nullable(),
  status: z.string().nullable(),
  dueDate: z.string().nullable(),
  quantity: z.coerce.number().nullable(),
  parentCode: z.string().nullable(),
  note: z.string().nullable(),
});

export type TraceStepRes = z.infer<typeof traceStepResSchema>;
