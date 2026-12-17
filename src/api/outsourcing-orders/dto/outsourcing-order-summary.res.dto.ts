import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OutsourcingOrderSummaryResDto {
  @Expose()
  status?: string;

  @Expose()
  supplierId?: string;

  @Expose()
  supplierName?: string;

  @Expose()
  @Type(() => Number)
  orderCount!: number;
}
