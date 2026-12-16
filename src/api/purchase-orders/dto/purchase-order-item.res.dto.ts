import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  DateField,
  NumberField,
  NumberFieldOptional,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { PurchaseRequestItemRefResDto } from '../../purchase-requests/dto/purchase-request-item-ref.res.dto.js';

@Exclude()
export class PurchaseOrderItemResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @NumberField({ description: 'SL đặt mua' })
  quantity!: number;

  @Expose()
  @NumberField({ description: 'SL đã nhập kho (Σ phiếu nhập POSTED)' })
  receivedQuantity!: number;

  @Expose()
  @NumberField({
    description:
      'Tồn thực tế hiện tại của vật tư (gộp mọi kho), để Kho tham chiếu khi nhập',
  })
  onHand!: number;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Đơn vị báo giá (null = báo theo đơn vị chính)',
  })
  quotationUnit!: string | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description: 'SL báo giá theo ĐVBG; thành tiền ước tính = đơn giá × SL này',
  })
  quotationQuantity!: number | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Lý do điều chỉnh SL' })
  quantityAdjustmentReason!: string | null;

  @Expose()
  @NumberFieldOptional({ nullable: true, description: 'Đơn giá' })
  unitPrice!: number | null;

  @Expose()
  @NumberField({ description: 'Thành tiền chưa thuế' })
  lineTotal!: number;

  @Expose()
  @NumberField({ description: 'Thuế suất VAT của dòng (%)' })
  vatPercent!: number;

  @Expose()
  @NumberField({ description: 'Tiền VAT của dòng' })
  vatAmount!: number;

  @Expose()
  @NumberField({ description: 'Thành tiền sau thuế' })
  amountWithVat!: number;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description:
      'Thành tiền (chưa thuế) còn lại nếu đóng sớm PO; null khi không đóng sớm được',
  })
  earlyCloseAmount!: number | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @DateField({ description: 'Ngày cần của ĐXMH nguồn của dòng này' })
  neededDate!: Date;

  @Expose()
  @ClassField(() => PurchaseRequestItemRefResDto)
  purchaseRequestItem!: PurchaseRequestItemRefResDto;
}
