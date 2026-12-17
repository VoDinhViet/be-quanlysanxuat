import { z } from 'zod';

import { OutsourcingOrderStatus } from '../../../database/schemas/index.js';

export const outsourcingOrderRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(OutsourcingOrderStatus),
  sendDate: z.coerce.date(),
});

export type OutsourcingOrderRefRes = z.infer<
  typeof outsourcingOrderRefResSchema
>;
