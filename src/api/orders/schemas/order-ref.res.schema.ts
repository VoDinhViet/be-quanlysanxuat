import { z } from 'zod';

import { orderResSchema } from './order.res.schema.js';

export const orderRefResSchema = orderResSchema.pick({ id: true, code: true });

export type OrderRefRes = z.infer<typeof orderRefResSchema>;
