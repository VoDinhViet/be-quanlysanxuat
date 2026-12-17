import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { OutsourcingOrderStatus } from '../../../database/schemas/index.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';

export class GetOutsourcingOrdersReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => OutsourcingOrderStatus)
  readonly status?: OutsourcingOrderStatus;
}
