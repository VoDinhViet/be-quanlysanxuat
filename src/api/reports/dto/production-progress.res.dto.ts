import { Exclude, Expose, Type } from 'class-transformer';

import { ProductionProgressStatusResDto } from './production-progress-status.res.dto.js';

@Exclude()
export class ProductionProgressResDto {
  @Expose()
  @Type(() => Number)
  total!: number;

  @Expose()
  @Type(() => ProductionProgressStatusResDto)
  breakdown!: ProductionProgressStatusResDto[];
}
