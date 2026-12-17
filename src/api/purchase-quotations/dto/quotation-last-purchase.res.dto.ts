import { Exclude, Expose, Type } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';

@Exclude()
export class QuotationLastPurchaseResDto {
  @Expose()
  itemId!: string;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @Type(() => Number)
  unitPrice!: number;

  @Expose()
  currency!: Currency;

  @Expose()
  @Type(() => Date)
  orderDate!: Date;
}
