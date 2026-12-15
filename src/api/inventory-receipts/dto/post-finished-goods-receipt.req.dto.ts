import {
  ClassFieldOptional,
  NumberField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';

export class PostFinishedGoodsReceiptLineReqDto {
  @UUIDField({ description: 'Id dòng phiếu nhập (inventory_receipt_items)' })
  readonly receiptItemId!: string;

  @NumberField({
    isPositive: true,
    description:
      'SL thực đếm — không lớn hơn SL trên phiếu (E332); thiếu thì phải ghi chú (E333)',
  })
  readonly actualQuantity!: number;

  @StringFieldOptional({
    maxLength: 500,
    description:
      'Lý do thiếu — bắt buộc khi actualQuantity nhỏ hơn SL trên phiếu',
  })
  readonly note?: string;
}

export class PostFinishedGoodsReceiptReqDto {
  @ClassFieldOptional(() => PostFinishedGoodsReceiptLineReqDto, {
    each: true,
    description:
      'SL thực đếm từng dòng — chỉ dùng cho phiếu PRODUCTION (sau OQC); bỏ qua thì nhập đủ SL trên phiếu',
  })
  readonly lines?: PostFinishedGoodsReceiptLineReqDto[];
}
