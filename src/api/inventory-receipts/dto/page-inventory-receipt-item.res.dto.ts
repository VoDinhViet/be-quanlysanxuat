import { Exclude, Expose, Type } from 'class-transformer';

import { ItemImageRefResDto } from '../../items/dto/item-image-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class PageInventoryReceiptItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => ItemImageRefResDto)
  item!: ItemImageRefResDto;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  unitPrice!: number | null;

  @Expose()
  note!: string | null;
}
