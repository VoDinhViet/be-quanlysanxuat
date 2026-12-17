import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class QcPassRateResDto {
  @Expose()
  @Type(() => Date)
  date!: Date;

  @Expose()
  @Type(() => Number)
  iqcPassRate!: number | null;

  @Expose()
  @Type(() => Number)
  oqcPassRate!: number | null;
}
