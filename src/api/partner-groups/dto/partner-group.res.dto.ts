import { Exclude, Expose } from 'class-transformer';

import {
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class PartnerGroupResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Business partner group code' })
  code!: string;

  @Expose()
  @StringField({ description: 'Business partner group name' })
  name!: string;
}
