import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class SupplierStatsResDto {
  @Expose()
  @Type(() => Number)
  total!: number;

  @Expose()
  @Type(() => Number)
  active!: number;

  @Expose()
  @Type(() => Number)
  paused!: number;

  @Expose()
  @Type(() => Number)
  stopped!: number;
}
