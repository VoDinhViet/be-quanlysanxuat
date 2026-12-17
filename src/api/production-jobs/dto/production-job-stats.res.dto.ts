import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ProductionJobStatsResDto {
  @Expose()
  @Type(() => Number)
  total!: number;

  @Expose()
  @Type(() => Number)
  pending!: number;

  @Expose()
  @Type(() => Number)
  inProgress!: number;

  @Expose()
  @Type(() => Number)
  waitingQc!: number;

  @Expose()
  @Type(() => Number)
  waitingDelivery!: number;

  @Expose()
  @Type(() => Number)
  completed!: number;
}
