import { Exclude, Expose } from 'class-transformer';

import { ClassField } from '../../../decorators/field.decorators.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { OutboundOrderRefResDto } from './outbound-order-ref.res.dto.js';

@Exclude()
export class OutboundOrderBusinessPartnerRefResDto extends OutboundOrderRefResDto {
  @Expose()
  @ClassField(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto;
}
