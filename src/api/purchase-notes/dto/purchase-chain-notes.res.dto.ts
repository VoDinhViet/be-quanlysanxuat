import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class PurchaseChainNoteItemResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  note!: string | null;
}

@Exclude()
export class PurchaseChainNotesResDto {
  @Expose()
  @Type(() => PurchaseChainNoteItemResDto)
  purchaseRequests!: PurchaseChainNoteItemResDto[];

  @Expose()
  @Type(() => PurchaseChainNoteItemResDto)
  quotations!: PurchaseChainNoteItemResDto[];

  @Expose()
  @Type(() => PurchaseChainNoteItemResDto)
  purchaseOrders!: PurchaseChainNoteItemResDto[];

  @Expose()
  @Type(() => PurchaseChainNoteItemResDto)
  inventoryReceipts!: PurchaseChainNoteItemResDto[];
}
