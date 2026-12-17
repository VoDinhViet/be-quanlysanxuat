import { Exclude, Expose, Type } from 'class-transformer';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';
import { InventoryReceiptRefResDto } from '../../inventory-receipts/dto/inventory-receipt-ref.res.dto.js';
import { IqcRefResDto } from '../../iqc/dto/iqc-ref.res.dto.js';
import { ItemUnitRefResDto } from '../../items/dto/item-unit-ref.res.dto.js';
import { OutsourcingReceiptRefResDto } from '../../outsourcing-receipts/dto/outsourcing-receipt-ref.res.dto.js';
import { PurchaseOrderRefResDto } from '../../purchase-orders/dto/purchase-order-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class SupplierReturnBaseResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  itemCode!: string;

  @Expose()
  itemName!: string;

  @Expose()
  @Type(() => ItemUnitRefResDto)
  item!: ItemUnitRefResDto | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @Type(() => PurchaseOrderRefResDto)
  purchaseOrder!: PurchaseOrderRefResDto | null;

  @Expose()
  @Type(() => InventoryReceiptRefResDto)
  inventoryReceipt!: InventoryReceiptRefResDto | null;

  @Expose()
  @Type(() => OutsourcingReceiptRefResDto)
  outsourcingReceipt!: OutsourcingReceiptRefResDto | null;

  @Expose()
  @Type(() => IqcRefResDto)
  iqc!: IqcRefResDto | null;

  @Expose()
  note!: string | null;

  @Expose()
  status!: InventoryDocumentStatus;

  @Expose()
  @Type(() => Date)
  returnDate!: Date;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
