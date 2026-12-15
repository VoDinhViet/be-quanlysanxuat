import { Exclude, Expose } from 'class-transformer';

import {
  IqcResult,
  OqcDisposition,
  ProductionOrderNcrAction,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  DateField,
  EnumField,
  EnumFieldOptional,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { ProductionJobOperationRefResDto } from '../../production-jobs/dto/production-job-operation-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OqcBomItemResDto } from './oqc.res.dto.js';

@Exclude()
export class PageOqcResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã OQC' })
  code!: string;

  @Expose()
  @ClassField(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Mã đơn hàng (SO)' })
  orderCode!: string | null;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Số PO của khách hàng (orders.buyerPoNo)',
  })
  buyerPoNo!: string | null;

  @Expose()
  @EnumFieldOptional(() => ProductionOrderNcrAction, {
    nullable: true,
    description:
      'Loại LSX phụ từ NCR (REWORK sửa chữa / REMAKE làm mới); null = Job từ LSX đơn hàng',
  })
  ncrAction!: ProductionOrderNcrAction | null;

  @Expose()
  @ClassField(() => ProductionJobOperationRefResDto)
  operation!: ProductionJobOperationRefResDto;

  @Expose()
  @ClassField(() => OqcBomItemResDto)
  bomItem!: OqcBomItemResDto;

  @Expose()
  @ClassField(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @FileField('imageFile', 'Ảnh sản phẩm / chi tiết')
  image!: FileResDto | null;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Phiên bản sản phẩm (revision)',
  })
  revision?: string;

  @Expose()
  @ClassField(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @NumberField({ description: 'Lot size (SL sản xuất thực tế)' })
  quantity!: number;

  @Expose()
  @DateField({ description: 'Ngày kiểm' })
  inspectionDate!: Date;

  @Expose()
  @EnumFieldOptional(() => IqcResult, { nullable: true })
  result!: IqcResult | null;

  @Expose()
  @EnumField(() => QualityInspectionStatus)
  status!: QualityInspectionStatus;

  @Expose()
  @EnumFieldOptional(() => OqcDisposition, {
    nullable: true,
    description: 'Cách xử lý khi FAIL',
  })
  disposition!: OqcDisposition | null;
}
