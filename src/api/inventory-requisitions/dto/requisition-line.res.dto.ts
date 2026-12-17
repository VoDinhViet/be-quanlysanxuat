import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class RequisitionLineResDto {
  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => Number)
  bomQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  issuedQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  onHand!: number;

  @Expose()
  @Type(() => Number)
  reservedQuantity!: number;

  @Expose()
  @Type(() => Number)
  issuableQuantity!: number;

  @Expose()
  @Type(() => Number)
  availableQuantity!: number;

  @Expose()
  @Type(() => Number)
  suggestedQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  remainingBom!: number | null;

  @Expose()
  isFullyIssued!: boolean;
}
