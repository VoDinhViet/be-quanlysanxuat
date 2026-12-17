import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { PurchaseRequestArchiveState } from '../types/purchase-request-archive.type.js';

export class GetPurchaseRequestsReqDto extends PageOptionsDto {
  @StringFieldOptional({
    description: 'Tìm theo tên hoặc mã vật tư có trong các dòng của đề xuất',
  })
  readonly supplyKeyword?: string;

  @UUIDFieldOptional({
    description: 'Filter theo LSX (production order) liên quan',
  })
  readonly productionOrderId?: string;

  @UUIDFieldOptional({ description: 'Filter theo Job đã sinh ra đề xuất' })
  readonly productionJobId?: string;

  @UUIDFieldOptional({ description: 'Filter theo người đề xuất (users.id)' })
  readonly requesterId?: string;

  @UUIDFieldOptional({ description: 'Filter theo bộ phận' })
  readonly departmentId?: string;

  @EnumFieldOptional(() => PurchaseRequestStatus)
  readonly status?: PurchaseRequestStatus;

  @EnumFieldOptional(() => PurchaseRequestArchiveState, {
    description:
      'Lọc theo lưu trữ: ACTIVE (mặc định, bỏ phiếu đã lưu trữ), ARCHIVABLE (đủ điều kiện lưu trữ), ARCHIVED',
  })
  readonly archiveState?: PurchaseRequestArchiveState;

  @DateFieldOptional({ description: 'Filter: neededDate = ngày này' })
  readonly neededDate?: Date;

  @DateFieldOptional({ description: 'Filter: createdAt >= createdStartDate' })
  readonly createdStartDate?: Date;

  @DateFieldOptional({ description: 'Filter: createdAt <= createdEndDate' })
  readonly createdEndDate?: Date;
}
