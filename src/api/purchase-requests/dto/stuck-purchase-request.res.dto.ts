import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class StuckPurchaseRequestResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  neededDate!: string;

  @Expose()
  @Type(() => Number)
  daysOverdue!: number;

  @Expose()
  @Type(() => Number)
  unorderedLineCount!: number;

  @Expose()
  @Type(() => Number)
  unorderedQuantity!: number;
}
