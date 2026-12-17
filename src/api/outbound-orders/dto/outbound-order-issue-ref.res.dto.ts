import { Exclude, Expose } from 'class-transformer';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';

@Exclude()
export class OutboundOrderIssueRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: InventoryDocumentStatus;
}
