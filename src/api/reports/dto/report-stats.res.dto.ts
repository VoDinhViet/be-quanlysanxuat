import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ReportStatsResDto {
  @Expose()
  @Type(() => Number)
  runningOrders!: number;

  @Expose()
  @Type(() => Number)
  runningOrdersTrendPercent!: number | null;

  @Expose()
  @Type(() => Number)
  orderDueDate!: number;

  @Expose()
  @Type(() => Number)
  orderDueDateTrendCount!: number | null;

  @Expose()
  @Type(() => Number)
  upcomingDueOrders!: number;

  @Expose()
  @Type(() => Number)
  upcomingDueWindowDays!: number | null;

  @Expose()
  @Type(() => Number)
  runningJobs!: number;

  @Expose()
  @Type(() => Number)
  runningJobsTrendCount!: number | null;

  @Expose()
  @Type(() => Number)
  jobsWaitingQc!: number;

  @Expose()
  @Type(() => Number)
  jobsWaitingQcTrendCount!: number | null;
}
