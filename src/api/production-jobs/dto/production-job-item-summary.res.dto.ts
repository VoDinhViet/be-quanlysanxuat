import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ProductionJobItemSummaryResDto {
  @Expose()
  itemId!: string;

  @Expose()
  itemCode!: string;

  @Expose()
  itemName!: string;

  @Expose()
  @Type(() => Number)
  jobCount!: number;
}
