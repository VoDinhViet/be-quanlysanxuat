import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OverduePurchaseOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  supplierName!: string;

  @Expose()
  expectedDate!: string;

  @Expose()
  @Type(() => Number)
  daysOverdue!: number;

  @Expose()
  @Type(() => Number)
  orderedQuantity!: number;

  @Expose()
  @Type(() => Number)
  receivedQuantity!: number;
}
