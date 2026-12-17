import { Exclude, Expose, Type } from 'class-transformer';

import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';

@Exclude()
export class InventoryBalanceResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  reservedQuantity!: number;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
