import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class QuotationStatusStatResDto {
  @Expose()
  status!: string;

  @Expose()
  @Type(() => Number)
  quotationCount!: number;
}
