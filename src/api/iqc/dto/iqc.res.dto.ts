import { Exclude, Expose, Type } from 'class-transformer';

import {
  IqcDisposition,
  IqcResult,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { InventoryReceiptRefResDto } from '../../inventory-receipts/dto/inventory-receipt-ref.res.dto.js';
import { ItemUnitRefResDto } from '../../items/dto/item-unit-ref.res.dto.js';
import { OutsourcingReceiptRefResDto } from '../../outsourcing-receipts/dto/outsourcing-receipt-ref.res.dto.js';
import { ProductionJobOperationRefResDto } from '../../production-jobs/dto/production-job-operation-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { PurchaseOrderRefResDto } from '../../purchase-orders/dto/purchase-order-ref.res.dto.js';
import { SupplierReturnRefResDto } from '../../supplier-returns/dto/supplier-return-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { QcFileResDto } from './qc-file.res.dto.js';

@Exclude()
export class IqcResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => InventoryReceiptRefResDto)
  inventoryReceipt!: InventoryReceiptRefResDto | null;

  @Expose()
  @Type(() => OutsourcingReceiptRefResDto)
  outsourcingReceipt!: OutsourcingReceiptRefResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => ProductionJobOperationRefResDto)
  productionJobOperation!: ProductionJobOperationRefResDto | null;

  @Expose()
  @Type(() => PurchaseOrderRefResDto)
  purchaseOrder!: PurchaseOrderRefResDto | null;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto | null;

  @Expose()
  @Type(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto | null;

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
  @Type(() => Date)
  inspectionDate!: Date;

  @Expose()
  result!: IqcResult | null;

  @Expose()
  disposition!: IqcDisposition | null;

  @Expose()
  status!: QualityInspectionStatus;

  @Expose()
  reason!: string | null;

  @Expose()
  note!: string | null;

  @Expose()
  resultNote!: string | null;

  @Expose()
  dispositionNote!: string | null;

  @Expose()
  @Type(() => Number)
  sortOkQty!: number | null;

  @Expose()
  @Type(() => Number)
  sortNgQty!: number | null;

  @Expose()
  @Type(() => QcFileResDto)
  qcEvidence!: QcFileResDto[];

  @Expose()
  @Type(() => QcFileResDto)
  dispositionEvidence!: QcFileResDto[];

  @Expose()
  @Type(() => SupplierReturnRefResDto)
  supplierReturn!: SupplierReturnRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  confirmerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  confirmedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  resolverBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  resolvedAt!: Date | null;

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
