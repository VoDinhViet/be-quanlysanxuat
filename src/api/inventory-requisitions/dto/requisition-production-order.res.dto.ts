import { PickType } from '@nestjs/mapped-types';
import { Exclude, Expose, Type } from 'class-transformer';

import { OrderResDto } from '../../orders/dto/order.res.dto.js';
import { ProductionOrderResDto } from '../../production-orders/dto/production-order.res.dto.js';

/** Đơn hàng của LSX: `code` là mã SO nội bộ, `buyerPoNo` là số PO của khách (cột "PO / Lý do"). */
@Exclude()
class RequisitionOrderResDto extends PickType(OrderResDto, [
  'id',
  'code',
  'buyerPoNo',
] as const) {}

/** `ProductionOrderRefResDto` chỉ có `id`/`code` (mã LSX); phiếu lãnh cần thêm đơn hàng nguồn nên
 * khai riêng ở đây, không đè lên DTO dùng chung. */
@Exclude()
export class RequisitionProductionOrderResDto extends PickType(
  ProductionOrderResDto,
  ['id', 'code'] as const,
) {
  @Expose()
  @Type(() => RequisitionOrderResDto)
  order!: RequisitionOrderResDto;
}
