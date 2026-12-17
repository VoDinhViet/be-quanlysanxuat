import { Exclude, Expose, Type } from 'class-transformer';

import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { BusinessPartnerBaseResDto } from './business-partner-base.res.dto.js';
import { PartnerPersonResDto } from './partner-person.res.dto.js';
import { PartnerGroupRefResDto } from './partner-group-ref.res.dto.js';

@Exclude()
export class PageBusinessPartnerResDto extends BusinessPartnerBaseResDto {
  @Expose()
  @Type(() => PartnerGroupRefResDto)
  group!: PartnerGroupRefResDto;

  @Expose()
  @Type(() => PartnerPersonResDto)
  people!: PartnerPersonResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;
}
