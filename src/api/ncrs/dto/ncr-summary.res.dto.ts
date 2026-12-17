import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class NcrSummaryResDto {
  @Type(() => Number)
  @Expose()
  count!: number;

  @Type(() => Number)
  @Expose()
  totalNgQty!: number;
}
