import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OutsourcingOrderRefResDto } from '../../outsourcing-orders/dto/outsourcing-order-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OutsourcingReceiptItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => OutsourcingOrderRefResDto)
  outsourcingOrder!: OutsourcingOrderRefResDto;

  @Expose()
  itemCode!: string;

  @Expose()
  itemName!: string;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto | null;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto | null;

  @Expose()
  operationCode!: string;

  @Expose()
  operationName!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  returnedQuantity!: number;

  @Expose()
  @Type(() => Number)
  weight!: number | null;

  @Expose()
  @Type(() => Number)
  area!: number | null;

  @Expose()
  note!: string | null;
}
