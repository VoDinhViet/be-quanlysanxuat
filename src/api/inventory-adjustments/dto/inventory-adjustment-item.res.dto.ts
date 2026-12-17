import { Exclude, Expose, Type } from 'class-transformer';

import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class InventoryAdjustmentItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  note!: string | null;
}
