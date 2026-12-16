import { PartnerStatus } from '../../../database/schemas/index.js';
import {
  ClassFieldOptional,
  EmailFieldOptional,
  EnumFieldOptional,
  PhoneFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { PartnerPersonReqDto } from './partner-person.req.dto.js';

export class UpdateBusinessPartnerReqDto {
  @StringFieldOptional({ description: 'Business partner name', maxLength: 255 })
  name?: string;

  @UUIDFieldOptional({ description: 'Business partner group id (Nhóm KH)' })
  partnerGroupId?: string;

  @StringFieldOptional({ description: 'Business partner code', maxLength: 50 })
  code?: string;

  @StringFieldOptional({
    description: 'Tax code (Mã số thuế)',
    nullable: true,
    maxLength: 50,
  })
  taxCode?: string | null;

  @PhoneFieldOptional({
    description: 'Phone number',
    nullable: true,
    maxLength: 30,
  })
  phoneNumber?: string | null;

  @EmailFieldOptional({ description: 'Email', nullable: true })
  email?: string | null;

  @StringFieldOptional({
    description: 'Address',
    nullable: true,
    maxLength: 500,
  })
  address?: string | null;

  @StringFieldOptional({ description: 'Note', nullable: true, maxLength: 1000 })
  note?: string | null;

  @EnumFieldOptional(() => PartnerStatus)
  status?: PartnerStatus;

  @ClassFieldOptional(() => PartnerPersonReqDto, { each: true })
  people?: PartnerPersonReqDto[];
}
