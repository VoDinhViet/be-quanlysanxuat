import { ItemType } from '../../../database/schemas/index.js';
import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';

export class GetInventoryBalancesReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => ItemType, {
    description: 'Bỏ trống = mọi loại (FG/SUPPLY)',
  })
  readonly itemType?: ItemType;
}
