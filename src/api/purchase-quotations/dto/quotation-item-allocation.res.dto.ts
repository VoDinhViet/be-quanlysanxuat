import { Exclude, Expose, Type } from 'class-transformer';

import { PurchaseRequestRefResDto } from '../../purchase-requests/dto/purchase-request-ref.res.dto.js';

@Exclude()
export class QuotationAllocationPurchaseRequestItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  note!: string | null;
}

@Exclude()
export class QuotationItemAllocationResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  quantityAdjustmentReason!: string | null;

  @Expose()
  @Type(() => PurchaseRequestRefResDto)
  purchaseRequest!: PurchaseRequestRefResDto;

  @Expose()
  @Type(() => QuotationAllocationPurchaseRequestItemResDto)
  purchaseRequestItem!: QuotationAllocationPurchaseRequestItemResDto;
}
