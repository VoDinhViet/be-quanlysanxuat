import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetInventoryRequisitionsReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => InventoryRequisitionType)
  readonly type?: InventoryRequisitionType;

  @EnumFieldOptional(() => InventoryRequisitionStatus)
  readonly status?: InventoryRequisitionStatus;

  @UUIDFieldOptional({ description: 'Filter theo người tạo (users.id)' })
  readonly createdBy?: string;

  @UUIDFieldOptional({ description: 'Filter theo LSX' })
  readonly productionOrderId?: string;

  @UUIDFieldOptional({ description: 'Filter theo Job' })
  readonly productionJobId?: string;

  @DateFieldOptional({
    description: 'Từ ngày (giờ Việt Nam), tính từ 00:00 của ngày này',
  })
  readonly startDate?: Date;

  @DateFieldOptional({
    description: 'Đến ngày (giờ Việt Nam), gồm cả ngày cuối',
  })
  readonly endDate?: Date;
}
