import { Exclude, Expose, Type } from 'class-transformer';

import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class ItemUnitResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => Number)
  conversionFactor!: number;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
