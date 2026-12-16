import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  ClassFieldOptional,
} from '../../../decorators/field.decorators.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { BusinessPartnerBaseResDto } from './business-partner-base.res.dto.js';
import { PartnerPersonResDto } from './partner-person.res.dto.js';
import { PartnerGroupRefResDto } from './partner-group-ref.res.dto.js';

@Exclude()
export class PageBusinessPartnerResDto extends BusinessPartnerBaseResDto {
  @Expose()
  @ClassField(() => PartnerGroupRefResDto)
  group!: PartnerGroupRefResDto;

  @Expose()
  @ClassField(() => PartnerPersonResDto, { each: true })
  people!: PartnerPersonResDto[];

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;
}
