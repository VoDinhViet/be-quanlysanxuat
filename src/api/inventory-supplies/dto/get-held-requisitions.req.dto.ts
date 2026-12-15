import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { InventoryRequisitionType } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetHeldRequisitionsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter theo bộ phận lãnh' })
  readonly departmentId?: string;

  @EnumFieldOptional(() => InventoryRequisitionType, {
    description:
      'Filter theo loại phiếu: PRODUCTION (sản xuất) hoặc OTHER (khác)',
  })
  readonly type?: InventoryRequisitionType;
}
