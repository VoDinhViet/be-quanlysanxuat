import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { UUIDFieldOptional } from '../../../decorators/field.decorators.js';

export class GetPendingOrderItemsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter theo công đoạn (danh mục sống)' })
  readonly operationId?: string;
}
