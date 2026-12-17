import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class PaymentRequestValueSummaryResDto {
  @Expose()
  status!: string;

  @Expose()
  @Type(() => Number)
  requestCount!: number;

  @Expose()
  @Type(() => Number)
  totalValue!: number;
}
