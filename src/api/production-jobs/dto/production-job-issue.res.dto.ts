import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class ProductionJobItemResDto {
  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class ProductionJobUnitResDto {
  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class ProductionJobIssueResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => ProductionJobItemResDto)
  item!: ProductionJobItemResDto;

  @Expose()
  @Type(() => ProductionJobUnitResDto)
  unit!: ProductionJobUnitResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => Number)
  onHand!: number;

  @Expose()
  @Type(() => Number)
  availableQuantity!: number;

  @Expose()
  @Type(() => Number)
  requiredQty!: number;

  @Expose()
  @Type(() => Number)
  issuedQuantity!: number;

  @Expose()
  @Type(() => Number)
  remainingQuantity!: number;
}
