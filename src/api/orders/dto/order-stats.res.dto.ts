import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OrderStatsResDto {
  @Expose()
  @Type(() => Number)
  totalOrders!: number;

  @Expose()
  @Type(() => Number)
  totalOrdersTrendPercent!: number | null;

  @Expose()
  @Type(() => Number)
  totalValue!: number;

  @Expose()
  @Type(() => Number)
  totalValueTrendPercent!: number | null;

  @Expose()
  @Type(() => Number)
  completedValue!: number;

  @Expose()
  @Type(() => Number)
  completedValuePercentOfTotal!: number;

  @Expose()
  @Type(() => Number)
  inProgress!: number;

  @Expose()
  @Type(() => Number)
  inProgressPercentOfTotal!: number;

  @Expose()
  @Type(() => Number)
  expired!: number;

  @Expose()
  @Type(() => Number)
  expiredTrendCount!: number;

  @Expose()
  @Type(() => Number)
  completed!: number;

  @Expose()
  @Type(() => Number)
  completedPercentOfTotal!: number;
}
