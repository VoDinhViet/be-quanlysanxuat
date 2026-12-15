import { Exclude, Expose } from 'class-transformer';

import {
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class CustomerGroupResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Customer group code' })
  code!: string;

  @Expose()
  @StringField({ description: 'Customer group name' })
  name!: string;
}
