import { Exclude, Expose } from 'class-transformer';

import { BlockingDocumentType } from '../types/purchase-request-archive.type.js';

@Exclude()
export class PurchaseRequestBlockingDocumentResDto {
  @Expose()
  type!: BlockingDocumentType;

  @Expose()
  id!: string;

  @Expose()
  code!: string;
}
