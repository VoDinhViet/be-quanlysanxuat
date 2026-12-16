import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { PartnerStatus } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetBusinessPartnersReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => PartnerStatus)
  readonly status?: PartnerStatus;

  @UUIDFieldOptional({ description: 'Filter by business partner group id' })
  readonly partnerGroupId?: string;
}
