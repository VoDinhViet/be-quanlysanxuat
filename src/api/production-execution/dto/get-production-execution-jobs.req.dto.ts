import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import {
  BooleanFieldOptional,
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { JobOperationProgress } from '../production-execution.constant.js';

export class GetProductionExecutionJobsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({
    description:
      'Công đoạn đang chọn (operations.id). Bỏ trống = "Tất cả công đoạn" người dùng được phép: mỗi dòng là một cặp Job × công đoạn',
  })
  readonly operationId?: string;

  @EnumFieldOptional(() => JobOperationProgress, {
    description: 'Lọc theo trạng thái công đoạn (cột operationStatus của dòng)',
  })
  readonly operationStatus?: JobOperationProgress;

  @BooleanFieldOptional({
    description:
      'true = chỉ Job có ít nhất một Part sẵn sàng làm ở công đoạn của dòng (cột waitingPartCount > 0)',
  })
  readonly ready?: boolean;

  @UUIDFieldOptional({ description: 'Lọc theo khách hàng' })
  readonly customerId?: string;

  @DateFieldOptional({ description: 'Filter: order.dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: order.dueDate <= endDate' })
  readonly endDate?: Date;
}
