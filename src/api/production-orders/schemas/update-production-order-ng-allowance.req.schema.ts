import { z } from 'zod';

/** Đặt tối đa một trong hai mức; cả hai `null` = xoá mức NG cho phép. */
export const updateProductionOrderNgAllowanceReqSchema = z.object({
  percent: z
    .number()
    .min(0)
    .max(100)
    .nullable()
    .describe('Mức NG cho phép theo % SL kế hoạch của từng công đoạn'),
  quantity: z
    .number()
    .min(0)
    .nullable()
    .describe('Mức NG cho phép theo SL cố định cho mỗi công đoạn'),
});

export type UpdateProductionOrderNgAllowanceReq = z.infer<
  typeof updateProductionOrderNgAllowanceReqSchema
>;
