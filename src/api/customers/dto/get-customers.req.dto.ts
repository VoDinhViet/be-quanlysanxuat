import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto';
import { CustomerStatus } from '../../../database/schemas';
import {
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators';

export class GetCustomersReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => CustomerStatus)
  readonly status?: CustomerStatus;

  @UUIDFieldOptional({ description: 'Filter by customer group id' })
  readonly customerGroupId?: string;
}
