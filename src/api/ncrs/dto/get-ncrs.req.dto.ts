import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { NcrStatus, NcrType } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetNcrsReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => NcrStatus)
  readonly status?: NcrStatus;

  @EnumFieldOptional(() => NcrType)
  readonly type?: NcrType;

  @UUIDFieldOptional({ description: 'Filter theo bộ phận phát sinh' })
  readonly departmentId?: string;

  @UUIDFieldOptional({ description: 'Filter theo khách hàng' })
  readonly customerId?: string;

  @UUIDFieldOptional({ description: 'Filter theo lệnh sản xuất (LSX) của Job' })
  readonly productionOrderId?: string;

  @UUIDFieldOptional({ description: 'Filter theo Job' })
  readonly productionJobId?: string;

  @DateFieldOptional({ description: 'Filter: ngày lập phiếu >= ngày này' })
  readonly createdStartDate?: Date;

  @DateFieldOptional({ description: 'Filter: ngày lập phiếu <= ngày này' })
  readonly createdEndDate?: Date;
}
