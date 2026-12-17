import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class PaymentRequestItemResDto {
  @Expose()
  id!: string;

  @Expose()
  supplyCode!: string;

  @Expose()
  supplyName!: string;

  @Expose()
  unit!: string;

  @Expose()
  @Type(() => Number)
  orderedQty!: number;

  @Expose()
  @Type(() => Number)
  receivedQty!: number;

  @Expose()
  quotationUnit!: string | null;

  @Expose()
  @Type(() => Number)
  orderedQuotationQty!: number | null;

  @Expose()
  @Type(() => Number)
  receivedQuotationQty!: number | null;

  @Expose()
  @Type(() => Number)
  unitPrice!: number;

  @Expose()
  @Type(() => Number)
  lineTotal!: number;

  @Expose()
  @Type(() => Number)
  vatPercent!: number;

  @Expose()
  @Type(() => Number)
  vatAmount!: number;

  @Expose()
  @Type(() => Number)
  amountWithVat!: number;
}
