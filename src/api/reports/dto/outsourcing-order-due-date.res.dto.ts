import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OutsourcingOrderDueDateResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  supplierName!: string;

  @Expose()
  @Type(() => Date)
  expectedReturnDate!: Date;
}
