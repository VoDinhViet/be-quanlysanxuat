import { CustomerStatus } from '../../../database/schemas/index.js';
import {
  ClassFieldOptional,
  EmailFieldOptional,
  EnumFieldOptional,
  PhoneFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { CustomerContactReqDto } from './customer-contact.req.dto.js';

export class UpdateCustomerReqDto {
  @StringFieldOptional({ description: 'Customer name', maxLength: 255 })
  name?: string;

  @UUIDFieldOptional({ description: 'Customer group id (Nhóm KH)' })
  customerGroupId?: string;

  @StringFieldOptional({ description: 'Customer code', maxLength: 50 })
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

  @EnumFieldOptional(() => CustomerStatus)
  status?: CustomerStatus;

  @ClassFieldOptional(() => CustomerContactReqDto, { each: true })
  contacts?: CustomerContactReqDto[];
}
