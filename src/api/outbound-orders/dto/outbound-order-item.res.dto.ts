import { PickType } from '@nestjs/swagger';
import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  ClassFieldOptional,
  NumberField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OrderResDto } from '../../orders/dto/order.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

// Màn chi tiết DO in số PO của khách (`buyerPoNo`) ở cột "PO / Job", không in mã SO.
@Exclude()
class OutboundOrderItemOrderRefResDto extends PickType(OrderResDto, [
  'id',
  'code',
  'buyerPoNo',
] as const) {}

@Exclude()
export class OutboundOrderItemResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => OutboundOrderItemOrderRefResDto)
  order!: OutboundOrderItemOrderRefResDto;

  @Expose()
  @UUIDField({
    description: 'Dòng PO nguồn (order_items) — round-trip khi Sửa (BUG-090)',
  })
  orderItemId!: string;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @ClassField(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @FileField('imageFile', 'Ảnh thành phẩm')
  image!: FileResDto | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Phiên bản (revision)' })
  revision?: string;

  @Expose()
  @ClassField(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @NumberField({ description: 'SL giao dòng này' })
  quantity!: number;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú dòng' })
  note!: string | null;

  @Expose()
  @NumberField({ description: 'SL đặt của dòng PO nguồn' })
  orderedQuantity!: number;

  @Expose()
  @NumberField({ description: 'SL đã xuất kho luỹ kế của dòng PO nguồn' })
  issuedQuantity!: number;

  @Expose()
  @NumberField({ description: 'Tồn kho hiện tại của thành phẩm (mọi kho)' })
  onHandQuantity!: number;

  @Expose()
  @NumberField({
    description:
      'Đã giữ chỗ bởi DO khác đang DRAFT/PENDING_APPROVAL/PENDING_DELIVERY — không tính phiếu này',
  })
  heldQuantity!: number;

  @Expose()
  @NumberField({ description: 'Có thể giao = Tồn TP − Đã giữ' })
  availableQuantity!: number;
}
