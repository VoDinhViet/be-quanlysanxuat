import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class IqcSupplierFailRateResDto {
  @Expose()
  supplierId!: string;

  @Expose()
  supplierName!: string;

  @Expose()
  @Type(() => Number)
  inspectionCount!: number;

  @Expose()
  @Type(() => Number)
  failCount!: number;

  @Expose()
  @Type(() => Number)
  failRate!: number;
}
