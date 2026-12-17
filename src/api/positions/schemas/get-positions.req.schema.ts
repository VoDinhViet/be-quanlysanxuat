import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { UUIDFieldOptional } from '../../../decorators/field.decorators.js';

export class GetPositionsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter by department id' })
  readonly departmentId?: string;
}
