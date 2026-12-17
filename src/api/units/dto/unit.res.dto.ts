import { Exclude, Expose, Type } from 'class-transformer';

import { UnitStatus, UnitType } from '../../../database/schemas/index.js';

@Exclude()
export class UnitResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  type!: UnitType;

  @Expose()
  status!: UnitStatus;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
