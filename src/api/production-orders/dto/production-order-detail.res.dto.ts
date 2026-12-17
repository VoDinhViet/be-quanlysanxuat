import { Exclude, Expose } from 'class-transformer';

import {
  ProductionOrderSourceType,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateFieldOptional,
  EnumField,
  NumberFieldOptional,
  StringFieldOptional,
  UUIDField,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { OrderSummaryResDto } from '../../orders/dto/order-summary.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ProductionOrderItemResDto } from './production-order-item.res.dto.js';

@Exclude()
export class ProductionOrderDetailResDto {
  @Expose()
  @UUIDField({ description: 'Production order id' })
  id!: string;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Mã LSX — null cho tới khi duyệt (APPROVED)',
  })
  code!: string | null;

  @Expose()
  @EnumField(() => ProductionOrderStatus)
  status!: ProductionOrderStatus;

  @Expose()
  @EnumField(() => ProductionOrderSourceType)
  sourceType!: ProductionOrderSourceType;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Mã NCR nguồn — chỉ có với LSX phụ (sourceType = NCR)',
  })
  ncrCode!: string | null;

  @Expose()
  @UUIDFieldOptional({
    nullable: true,
    description: 'Id NCR nguồn — để truy vết sang NCR (null = LSX đơn hàng)',
  })
  ncrId!: string | null;

  @Expose()
  @DateFieldOptional({
    nullable: true,
    description:
      'Thời điểm duyệt LSX — null khi còn PENDING (kể cả sau khi huỷ duyệt)',
  })
  approvedAt!: Date | null;

  @Expose()
  @ClassField(() => OrderSummaryResDto)
  order!: OrderSummaryResDto;

  @Expose()
  @ClassFieldOptional(() => FileResDto, {
    nullable: true,
    description: 'File LSX đã ký (scan/PDF)',
  })
  signedFile!: FileResDto | null;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description:
      'Ghi chú của chính LSX — khác `order.note` (ghi chú đơn hàng gốc)',
  })
  productionOrderNote!: string | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description:
      'Mức NG cho phép theo % SL kế hoạch của từng công đoạn — null = không đặt theo %',
  })
  allowedNgPercent!: number | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description:
      'Mức NG cho phép theo SL cố định cho mỗi công đoạn — null = không đặt theo SL',
  })
  allowedNgQuantity!: number | null;

  @Expose()
  @ClassField(() => ProductionOrderItemResDto, { each: true })
  items!: ProductionOrderItemResDto[];
}
