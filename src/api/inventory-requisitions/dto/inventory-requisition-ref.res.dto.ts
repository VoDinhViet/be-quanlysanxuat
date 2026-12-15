import { Exclude, Expose } from 'class-transformer';

import {
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class InventoryRequisitionRefResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu lãnh' })
  code!: string;
}
