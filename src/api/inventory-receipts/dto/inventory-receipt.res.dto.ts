import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryDocumentStatus,
  InventoryReceiptAssetType,
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../../database/schemas/index.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto.js';
import { PurchaseOrderRefResDto } from '../../purchase-orders/dto/purchase-order-ref.res.dto.js';
import { PurchaseRequestRefResDto } from '../../purchase-requests/dto/purchase-request-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { InventoryReceiptItemResDto } from './inventory-receipt-item.res.dto.js';

@Exclude()
export class InventoryReceiptResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  receiptType!: InventoryReceiptType;

  @Expose()
  stockKind!: ReceiptStockKind;

  @Expose()
  assetType!: InventoryReceiptAssetType;

  @Expose()
  status!: InventoryDocumentStatus;

  @Expose()
  requiresIqc!: boolean;

  @Expose()
  @Type(() => Date)
  receiptDate!: Date;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto | null;

  @Expose()
  @Type(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto | null;

  @Expose()
  @Type(() => PurchaseRequestRefResDto)
  purchaseRequest!: PurchaseRequestRefResDto | null;

  @Expose()
  @Type(() => ProductionOrderRefResDto)
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => PurchaseOrderRefResDto)
  purchaseOrders!: PurchaseOrderRefResDto[];

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];

  @Expose()
  reason!: string | null;

  @Expose()
  @Type(() => InventoryReceiptItemResDto)
  items!: InventoryReceiptItemResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  confirmerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  confirmedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  posterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  postedAt!: Date | null;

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
