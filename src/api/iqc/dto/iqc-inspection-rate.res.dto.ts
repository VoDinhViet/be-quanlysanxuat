import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class IqcInspectionRateResDto {
  @Expose()
  day?: string;

  @Expose()
  supplierName?: string;

  @Expose()
  decision!: string | null;

  @Expose()
  @Type(() => Number)
  inspectionCount!: number;
}
