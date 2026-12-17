import { z } from 'zod';

import { outsourcingOrderItemReqSchema } from './outsourcing-order-item.req.schema.js';

export const createOutsourcingOrderReqSchema = z.object({
  supplierId: z.uuid().describe('NCC gia công'),
  sendDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày gửi'),
  expectedReturnDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .nullable()
    .optional()
    .describe('Ngày hẹn về'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Ghi chú'),
  items: z.array(outsourcingOrderItemReqSchema),
});

export type CreateOutsourcingOrderReq = z.infer<
  typeof createOutsourcingOrderReqSchema
>;
