import { Exclude, Expose } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  EnumFieldOptional,
  NumberField,
  NumberFieldOptional,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { ItemImageRefResDto } from '../../items/dto/item-image-ref.res.dto.js';
import { PurchaseOrderRefResDto } from '../../purchase-orders/dto/purchase-order-ref.res.dto.js';
import { PurchaseOrderItemRefResDto } from '../../purchase-orders/dto/purchase-order-item-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class InventoryReceiptItemResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => ItemImageRefResDto)
  item!: ItemImageRefResDto;

  @Expose()
  @ClassField(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @NumberField({ description: 'Số lượng' })
  quantity!: number;

  @Expose()
  @NumberFieldOptional({ nullable: true, description: 'Đơn giá' })
  unitPrice!: number | null;

  @Expose()
  @EnumFieldOptional(() => Currency, {
    nullable: true,
    description: 'Tiền tệ của PO nguồn; null khi dòng không đến từ PO',
  })
  currency!: Currency | null;

  @Expose()
  @ClassFieldOptional(() => UnitRefResDto, {
    nullable: true,
    description:
      'ĐVBG của dòng PO tương ứng (null = không báo giá theo đơn vị khác)',
  })
  quotationUnit!: UnitRefResDto | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description: 'SL thực tế theo ĐVBG do kho nhập',
  })
  quotationQuantity!: number | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description: 'SL báo giá theo ĐVBG ghi trên dòng PO',
  })
  orderedQuotationQuantity!: number | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @ClassFieldOptional(() => PurchaseOrderItemRefResDto, { nullable: true })
  purchaseOrderItem!: PurchaseOrderItemRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => PurchaseOrderRefResDto, {
    nullable: true,
    description: 'PO của dòng PO nguồn; null khi dòng không đến từ PO',
  })
  purchaseOrder!: PurchaseOrderRefResDto | null;

  @Expose()
  @NumberField({ description: 'Tồn thực tế (gộp mọi kho), đọc lúc gọi API' })
  onHand!: number;

  @Expose()
  @NumberField({
    description:
      'Nhu cầu BOM — tổng requiredQty của Job liên quan, hoặc mọi Job của LSX nếu không có Job cụ thể',
  })
  bomDemand!: number;

  @Expose()
  @NumberField({
    description:
      'Tồn khả dụng của hệ thống (cùng công thức màn Tồn kho vật tư), có thể âm',
  })
  available!: number;

  @Expose()
  @NumberField({
    description:
      'Phần tồn thực tế bị nhu cầu LSX này chiếm = min(onHand, bomDemand)',
  })
  fromStock!: number;

  @Expose()
  @NumberFieldOptional({
    description: 'Số lượng đã xuất trả NCC (từ các phiếu trả NCC đã POSTED)',
  })
  returnedQuantity?: number;

  @Expose()
  @NumberFieldOptional({
    description:
      'Số lượng thực nhận vào kho = max(quantity − returnedQuantity, 0)',
  })
  actualQuantity?: number;
}
