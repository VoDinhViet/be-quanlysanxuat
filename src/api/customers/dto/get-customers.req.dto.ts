import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { CustomerStatus } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetCustomersReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => CustomerStatus)
  readonly status?: CustomerStatus;

  @UUIDFieldOptional({ description: 'Filter by customer group id' })
  readonly customerGroupId?: string;
}
