import { Exclude, Expose, Type } from 'class-transformer';

import { OrderItemRefResDto } from '../../orders/dto/order-item-ref.res.dto.js';

@Exclude()
export class PurchaseRequestItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => OrderItemRefResDto)
  item!: OrderItemRefResDto;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  onHand!: number;

  @Expose()
  @Type(() => Number)
  bomDemand!: number;

  @Expose()
  @Type(() => Number)
  available!: number;

  @Expose()
  @Type(() => Number)
  fromStock!: number;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Date)
  cancelledAt!: Date | null;

  @Expose()
  get requiresPurchase(): boolean {
    return !this.cancelledAt;
  }
}
