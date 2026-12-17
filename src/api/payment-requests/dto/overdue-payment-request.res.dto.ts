import { Exclude, Expose, Type } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';

@Exclude()
export class OverduePaymentRequestResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  supplierName!: string;

  @Expose()
  dueDate!: string;

  @Expose()
  @Type(() => Number)
  daysOverdue!: number;

  @Expose()
  @Type(() => Number)
  requestedAmount!: number;

  @Expose()
  currency!: Currency;
}
