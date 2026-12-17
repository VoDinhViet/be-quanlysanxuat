import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class PurchaseOrderSupplierValueResDto {
  @Expose()
  supplierId!: string;

  @Expose()
  supplierName!: string;

  @Expose()
  @Type(() => Number)
  totalValue!: number;

  @Expose()
  @Type(() => Number)
  orderCount!: number;
}
