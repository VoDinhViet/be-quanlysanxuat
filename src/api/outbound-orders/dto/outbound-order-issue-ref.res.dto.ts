import { Exclude, Expose } from 'class-transformer';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';
import {
  EnumField,
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class OutboundOrderIssueRefResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu xuất kho' })
  code!: string;

  @Expose()
  @EnumField(() => InventoryDocumentStatus)
  status!: InventoryDocumentStatus;
}
