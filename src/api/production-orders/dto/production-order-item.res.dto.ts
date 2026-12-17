import { Exclude, Expose, Type } from 'class-transformer';

import { OrderItemRefResDto } from '../../orders/dto/order-item-ref.res.dto.js';

@Exclude()
export class ProductionOrderItemResDto {
  @Expose()
  orderItemId!: string;

  @Expose()
  @Type(() => OrderItemRefResDto)
  item!: OrderItemRefResDto;

  @Expose()
  revision?: string;

  @Expose()
  @Type(() => Number)
  orderQty!: number;

  @Expose()
  @Type(() => Number)
  onHandQty!: number;

  @Expose()
  @Type(() => Number)
  availableQty!: number;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  fromStockQty!: number;
}
