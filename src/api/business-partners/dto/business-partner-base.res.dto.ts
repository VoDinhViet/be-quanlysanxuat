import { Exclude, Expose } from 'class-transformer';

import { PartnerStatus } from '../../../database/schemas/index.js';
import {
  DateField,
  EnumField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class BusinessPartnerBaseResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Business partner code' })
  code!: string;

  @Expose()
  @StringField({ description: 'Business partner name' })
  name!: string;

  @Expose()
  @StringFieldOptional({ nullable: true })
  taxCode!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  phoneNumber!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  email!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  address!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @EnumField(() => PartnerStatus)
  status!: PartnerStatus;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
