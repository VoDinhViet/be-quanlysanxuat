import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class SupplierReturnSummaryResDto {
  @Expose()
  status?: string;

  @Expose()
  supplierId?: string;

  @Expose()
  supplierName?: string;

  @Expose()
  @Type(() => Number)
  returnCount!: number;

  @Expose()
  @Type(() => Number)
  totalQuantity!: number;
}
