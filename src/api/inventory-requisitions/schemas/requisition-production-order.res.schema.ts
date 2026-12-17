import type { z } from 'zod';

import { orderBaseResSchema } from '../../orders/schemas/order-base.res.schema.js';
import { productionOrderResSchema } from '../../production-orders/schemas/production-order.res.schema.js';

/** Đơn hàng của LSX: `code` là mã SO nội bộ, `buyerPoNo` là số PO của khách (cột "PO / Lý do"). */
const requisitionOrderResSchema = orderBaseResSchema.pick({
  id: true,
  code: true,
  buyerPoNo: true,
});

/** `productionOrderRefResSchema` chỉ có `id`/`code` (mã LSX); phiếu lãnh cần thêm đơn hàng nguồn nên
 * khai riêng ở đây, không đè lên schema dùng chung. */
export const requisitionProductionOrderResSchema = productionOrderResSchema
  .pick({ id: true, code: true })
  .extend({ order: requisitionOrderResSchema });

export type RequisitionProductionOrderRes = z.infer<
  typeof requisitionProductionOrderResSchema
>;
