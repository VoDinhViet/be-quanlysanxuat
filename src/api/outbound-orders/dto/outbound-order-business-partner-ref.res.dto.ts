import { Exclude, Expose, Type } from 'class-transformer';

import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { OutboundOrderRefResDto } from './outbound-order-ref.res.dto.js';

@Exclude()
export class OutboundOrderBusinessPartnerRefResDto extends OutboundOrderRefResDto {
  @Expose()
  @Type(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto;
}
