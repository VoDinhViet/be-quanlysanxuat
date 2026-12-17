import { Exclude, Expose, Type } from 'class-transformer';

import { ItemUnitRefResDto } from '../../items/dto/item-unit-ref.res.dto.js';
import { PurchaseRequestRefResDto } from './purchase-request-ref.res.dto.js';

@Exclude()
export class PurchaseRequestItemRefResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => PurchaseRequestRefResDto)
  purchaseRequest!: PurchaseRequestRefResDto;

  @Expose()
  @Type(() => ItemUnitRefResDto)
  item!: ItemUnitRefResDto;
}
