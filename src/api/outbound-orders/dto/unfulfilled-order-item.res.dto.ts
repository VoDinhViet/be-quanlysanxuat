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
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OrderResDto } from '../../orders/dto/order.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
class UnfulfilledOrderRefResDto extends PickType(OrderResDto, [
  'id',
  'code',
  'buyerPoNo',
] as const) {}

@Exclude()
export class UnfulfilledOrderItemResDto {
  @Expose()
  @UUIDField({
    description: 'Dòng PO nguồn — gửi lại chính id này khi lập phiếu DO',
  })
  orderItemId!: string;

  @Expose()
  @ClassField(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto;

  @Expose()
  @ClassField(() => UnfulfilledOrderRefResDto)
  order!: UnfulfilledOrderRefResDto;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  job!: ProductionJobRefResDto | null;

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
  @NumberField({ description: 'SL đặt của dòng PO' })
  orderedQuantity!: number;

  @Expose()
  @NumberField({ description: 'SL đã xuất kho luỹ kế của dòng PO' })
  issuedQuantity!: number;

  @Expose()
  @NumberField({ description: 'Tồn kho hiện tại của thành phẩm (mọi kho)' })
  onHandQuantity!: number;

  @Expose()
  @NumberField({
    description:
      'Đã giữ chỗ bởi DO khác đang DRAFT/PENDING_APPROVAL/PENDING_DELIVERY',
  })
  heldQuantity!: number;

  @Expose()
  @NumberField({ description: 'Có thể giao = Tồn TP − Đã giữ' })
  availableQuantity!: number;
}
