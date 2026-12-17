import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ProductionOrderStatusStatResDto {
  @Expose()
  status!: string;

  @Expose()
  @Type(() => Number)
  productionOrderCount!: number;
}
