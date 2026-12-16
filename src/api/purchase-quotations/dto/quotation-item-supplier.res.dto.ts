import { Exclude, Expose } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateFieldOptional,
  EnumField,
  NumberFieldOptional,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { QuotationItemSupplierLastPurchaseResDto } from './quotation-item-supplier-last-purchase.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class QuotationItemSupplierResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @NumberFieldOptional({ nullable: true, description: 'Đơn giá NCC báo' })
  unitPrice!: number | null;

  @Expose()
  @EnumField(() => Currency)
  currency!: Currency;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    maxLength: 50,
    description: 'Đơn vị báo giá (ĐVBG) khi NCC báo khác đơn vị chính',
  })
  quotationUnit!: string | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description: 'SL báo giá theo ĐVBG; thành tiền = đơn giá × SL báo giá',
  })
  quotationQuantity!: number | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    int: true,
    description: 'Thời gian giao hàng (ngày)',
  })
  leadTimeDays!: number | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @ClassFieldOptional(() => QuotationItemSupplierLastPurchaseResDto, {
    nullable: true,
    description:
      'Giá + ngày lần đặt mua gần nhất của đúng vật tư này với NCC này',
  })
  lastPurchase!: QuotationItemSupplierLastPurchaseResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  selectorBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true, description: 'Thời điểm thắng thầu' })
  selectedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => FileResDto, { each: true })
  files!: FileResDto[];
}
