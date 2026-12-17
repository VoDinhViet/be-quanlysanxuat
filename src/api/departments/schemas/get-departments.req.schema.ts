import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { BooleanFieldOptional } from '../../../decorators/field.decorators.js';

export class GetDepartmentsReqDto extends PageOptionsDto {
  @BooleanFieldOptional({ description: 'Filter by active status' })
  isActive?: boolean;
}
