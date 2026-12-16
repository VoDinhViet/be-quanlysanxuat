import { Exclude, Expose } from 'class-transformer';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import { BusinessPartnerBaseResDto } from '../../business-partners/dto/business-partner-base.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  EnumFieldOptional,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class ProductionJobResDto {
  @Expose()
  @UUIDField({ description: 'Job id — dùng cho GET /production-jobs/:jobId' })
  id!: string;

  @Expose()
  @StringField({ description: 'Mã Job' })
  code!: string;

  @Expose()
  @StringField({ description: 'Mã đơn hàng (SO)' })
  orderCode!: string;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Số PO của khách hàng trên đơn hàng gốc',
  })
  buyerPoNo!: string | null;

  @Expose()
  @ClassFieldOptional(() => BusinessPartnerBaseResDto, { nullable: true })
  partner!: BusinessPartnerBaseResDto | null;

  @Expose()
  @ClassField(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Phiên bản (revision)' })
  revision?: string;

  @Expose()
  @FileField('imageFile', 'Ảnh sản phẩm')
  image!: FileResDto | null;

  @Expose()
  @NumberField({
    description: 'Qty (PO) — SL cần sản xuất, đã gộp theo sản phẩm',
  })
  quantity!: number;

  @Expose()
  @DateField({ description: 'Ngày đặt hàng' })
  orderDate!: Date;

  @Expose()
  @DateFieldOptional({ nullable: true, description: 'Ngày giao hàng yêu cầu' })
  dueDate!: Date | null;

  @Expose()
  @EnumField(() => ProductionJobStatus, { description: 'Trạng thái Job' })
  status!: ProductionJobStatus;

  @Expose()
  @EnumFieldOptional(() => ProductionOrderNcrAction, {
    nullable: true,
    description:
      'Loại LSX phụ từ NCR (REWORK sửa chữa / REMAKE làm mới); null = Job từ LSX đơn hàng',
  })
  ncrAction!: ProductionOrderNcrAction | null;
}
