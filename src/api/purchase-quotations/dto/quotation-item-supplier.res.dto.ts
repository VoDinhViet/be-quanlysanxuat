import { Exclude, Expose, Type } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { QuotationItemSupplierLastPurchaseResDto } from './quotation-item-supplier-last-purchase.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class QuotationItemSupplierResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @Type(() => Number)
  unitPrice!: number | null;

  @Expose()
  currency!: Currency;

  @Expose()
  quotationUnit!: string | null;

  @Expose()
  @Type(() => Number)
  quotationQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  leadTimeDays!: number | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => QuotationItemSupplierLastPurchaseResDto)
  lastPurchase!: QuotationItemSupplierLastPurchaseResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  selectorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  selectedAt!: Date | null;

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];
}
