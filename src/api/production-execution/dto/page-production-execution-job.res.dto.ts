import { Exclude, Expose } from 'class-transformer';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  DateField,
  DateFieldOptional,
  EnumField,
  EnumFieldOptional,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import {
  JobOperationEvaluation,
  JobOperationProgress,
} from '../production-execution.constant.js';

@Exclude()
export class ProductionExecutionItemRefResDto {
  @Expose()
  @StringField({ description: 'Mã sản phẩm' })
  code!: string;

  @Expose()
  @StringField({ description: 'Phiên bản (revision)' })
  revision!: string;

  @Expose()
  @StringField({ description: 'Tên sản phẩm' })
  name!: string;
}

@Exclude()
export class PageProductionExecutionJobResDto {
  @Expose()
  @UUIDField({ description: 'Job id' })
  jobId!: string;

  @Expose()
  @StringField({ description: 'Mã Job' })
  jobCode!: string;

  @Expose()
  @UUIDField({ description: 'Công đoạn của dòng này (operations.id)' })
  operationId!: string;

  @Expose()
  @StringField({ description: 'Mã công đoạn' })
  operationCode!: string;

  @Expose()
  @StringField({ description: 'Tên công đoạn' })
  operationName!: string;

  @Expose()
  @StringField({ description: 'Mã đơn hàng (SO)' })
  orderCode!: string;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Số PO của khách hàng trên đơn hàng gốc (Buyer PO No)',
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
  @ClassField(() => ProductionExecutionItemRefResDto)
  item!: ProductionExecutionItemRefResDto;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Phiên bản sản phẩm (revision)',
  })
  revision?: string;

  @Expose()
  @FileField('imageFile', 'Ảnh sản phẩm')
  image!: FileResDto | null;

  @Expose()
  @NumberField({ description: 'SL cần sản xuất' })
  quantity!: number;

  @Expose()
  @DateField({ description: 'Ngày đặt hàng' })
  orderDate!: Date;

  @Expose()
  @DateFieldOptional({ nullable: true, description: 'Ngày giao hàng yêu cầu' })
  dueDate!: Date | null;

  @Expose()
  @EnumField(() => ProductionJobStatus, { description: 'Trạng thái Job' })
  jobStatus!: ProductionJobStatus;

  @Expose()
  @DateFieldOptional({
    nullable: true,
    description:
      'Hạn hoàn thành của công đoạn đang chọn — muộn nhất qua mọi Part của Job; null = chưa đặt hạn',
  })
  operationDueDate!: Date | null;

  @Expose()
  @EnumField(() => JobOperationProgress, {
    description: 'Tiến độ công đoạn đang chọn của Job',
  })
  operationStatus!: JobOperationProgress;

  @Expose()
  @EnumFieldOptional(() => JobOperationEvaluation, {
    nullable: true,
    description:
      'Đúng/trễ hạn của công đoạn đã xong; null = chưa xong hoặc không có hạn để so',
  })
  operationEvaluation!: JobOperationEvaluation | null;

  @Expose()
  @NumberField({
    description:
      'Số Part của Job đã sẵn sàng làm ở công đoạn của dòng (công đoạn trước đã xong hết số lượng, chính nó chưa xong)',
  })
  waitingPartCount!: number;
}
