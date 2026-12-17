import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class InventoryReceiptStatusStatResDto {
  @Expose()
  receiptType!: string;

  @Expose()
  status!: string;

  @Expose()
  @Type(() => Number)
  receiptCount!: number;
}
