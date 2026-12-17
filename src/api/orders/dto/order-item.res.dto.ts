import { Exclude, Expose, Type } from 'class-transformer';

import { OrderItemStatus } from '../../../database/schemas/index.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OrderItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  issuedQty!: number;

  @Expose()
  @Type(() => Number)
  productionQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  remainingQty!: number;

  @Expose()
  @Type(() => Number)
  unitPrice!: number;

  @Expose()
  @Type(() => Number)
  discountPercent!: number;

  @Expose()
  @Type(() => Number)
  lineTotal!: number;

  @Expose()
  note!: string | null;

  @Expose()
  status!: OrderItemStatus;

  @Expose()
  @Type(() => Number)
  sortOrder!: number;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;
}
