import { z } from 'zod';

import { iqcResSchema } from './iqc.res.schema.js';

export const iqcRefResSchema = iqcResSchema.pick({ id: true, code: true });

export type IqcRefRes = z.infer<typeof iqcRefResSchema>;
