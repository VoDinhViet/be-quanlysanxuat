import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ReportAlertsResDto {
  @Expose()
  @Type(() => Number)
  jobDueDate!: number;

  @Expose()
  @Type(() => Number)
  outsourcingOrderDueDate!: number;

  @Expose()
  @Type(() => Number)
  upcomingDeliveries!: number;
}
