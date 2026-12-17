import { Exclude, Expose, Type } from 'class-transformer';

import { PaymentMethod, PaymentTerm } from '../../../database/schemas/index.js';

@Exclude()
export class SupplierPaymentResDto {
  @Expose()
  bankName!: string | null;

  @Expose()
  bankAccountNumber!: string | null;

  @Expose()
  bankAccountHolder!: string | null;

  @Expose()
  bankBranch!: string | null;

  @Expose()
  defaultPaymentMethod!: PaymentMethod | null;

  @Expose()
  defaultPaymentTerm!: PaymentTerm | null;

  @Expose()
  @Type(() => Number)
  creditLimit!: number | null;

  @Expose()
  @Type(() => Date)
  creditLimitStartDate!: Date | null;
}
