import { Exclude, Expose, Type } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';

@Exclude()
export class QuotationItemSupplierLastPurchaseResDto {
  @Expose()
  @Type(() => Number)
  unitPrice!: number;

  @Expose()
  currency!: Currency;

  @Expose()
  @Type(() => Date)
  orderDate!: Date;
}
