import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OverdueOutsourcingOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  supplierName!: string;

  @Expose()
  expectedReturnDate!: string;

  @Expose()
  @Type(() => Number)
  daysOverdue!: number;

  @Expose()
  status!: string;
}
