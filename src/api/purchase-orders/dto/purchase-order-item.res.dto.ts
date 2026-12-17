import { Exclude, Expose, Type } from 'class-transformer';

import { PurchaseRequestItemRefResDto } from '../../purchase-requests/dto/purchase-request-item-ref.res.dto.js';

@Exclude()
export class PurchaseOrderItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  receivedQuantity!: number;

  @Expose()
  @Type(() => Number)
  onHand!: number;

  @Expose()
  quotationUnit!: string | null;

  @Expose()
  @Type(() => Number)
  quotationQuantity!: number | null;

  @Expose()
  quantityAdjustmentReason!: string | null;

  @Expose()
  @Type(() => Number)
  unitPrice!: number | null;

  @Expose()
  @Type(() => Number)
  lineTotal!: number;

  @Expose()
  @Type(() => Number)
  vatPercent!: number;

  @Expose()
  @Type(() => Number)
  vatAmount!: number;

  @Expose()
  @Type(() => Number)
  amountWithVat!: number;

  @Expose()
  @Type(() => Number)
  earlyCloseAmount!: number | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Date)
  neededDate!: Date;

  @Expose()
  @Type(() => PurchaseRequestItemRefResDto)
  purchaseRequestItem!: PurchaseRequestItemRefResDto;
}
