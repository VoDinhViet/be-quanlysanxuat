import {
  BooleanFieldOptional,
  EmailFieldOptional,
  PhoneFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class PartnerPersonReqDto {
  @UUIDFieldOptional({
    description:
      'Id of the contact person being edited; omit for a new contact person',
  })
  id?: string;

  @StringField({ description: 'Contact full name', maxLength: 255 })
  name!: string;

  @StringFieldOptional({
    description: 'Position/title',
    nullable: true,
    maxLength: 255,
  })
  position?: string | null;

  @PhoneFieldOptional({
    description: 'Phone number',
    nullable: true,
    maxLength: 30,
  })
  phoneNumber?: string | null;

  @EmailFieldOptional({ description: 'Email', nullable: true })
  email?: string | null;

  @StringFieldOptional({ description: 'Note', nullable: true, maxLength: 500 })
  note?: string | null;

  @BooleanFieldOptional({ description: 'Mark as the primary contact person' })
  isPrimary?: boolean;
}
