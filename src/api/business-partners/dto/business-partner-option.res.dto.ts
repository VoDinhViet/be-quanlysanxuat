import { Exclude, Expose } from 'class-transformer';

import {
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class BusinessPartnerOptionResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField()
  code!: string;

  @Expose()
  @StringField()
  name!: string;
}
