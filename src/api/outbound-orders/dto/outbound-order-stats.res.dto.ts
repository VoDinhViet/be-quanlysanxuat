import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OutboundOrderStatsResDto {
  @Expose()
  @Type(() => Number)
  total!: number;

  @Expose()
  @Type(() => Number)
  notInvoiced!: number;
}
