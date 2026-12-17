import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OrderValueSummaryResDto {
  @Expose()
  month?: string;

  @Expose()
  status?: string;

  @Expose()
  partnerName?: string;

  @Expose()
  salespersonName?: string;

  @Expose()
  @Type(() => Number)
  totalValue!: number;

  @Expose()
  @Type(() => Number)
  orderCount!: number;
}
