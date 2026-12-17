import { Exclude, Expose, Type } from 'class-transformer';

import { ProductionJobStatus } from '../../../database/schemas/index.js';

@Exclude()
export class ProductionProgressStatusResDto {
  @Expose()
  status!: ProductionJobStatus;

  @Expose()
  @Type(() => Number)
  count!: number;

  @Expose()
  @Type(() => Number)
  percent!: number;
}
