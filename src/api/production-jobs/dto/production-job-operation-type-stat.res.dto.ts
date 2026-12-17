import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ProductionJobOperationTypeStatResDto {
  @Expose()
  type!: string;

  @Expose()
  @Type(() => Number)
  operationCount!: number;
}
