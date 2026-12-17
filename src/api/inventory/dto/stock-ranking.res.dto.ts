import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class StockRankingResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  minStock!: number;
}
