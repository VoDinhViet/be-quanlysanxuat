import { Exclude, Expose } from 'class-transformer';

import {
  InventoryDocumentStatus,
  InventoryReceiptAssetType,
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../../database/schemas/index.js';
import {
  BooleanField,
  ClassField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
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
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu' })
  code!: string;

  @Expose()
  @EnumField(() => InventoryReceiptType)
  receiptType!: InventoryReceiptType;

  @Expose()
  @EnumField(() => ReceiptStockKind)
  stockKind!: ReceiptStockKind;

  @Expose()
  @EnumField(() => InventoryReceiptAssetType)
  assetType!: InventoryReceiptAssetType;

  @Expose()
  @EnumField(() => InventoryDocumentStatus)
  status!: InventoryDocumentStatus;

  @Expose()
  @BooleanField()
  requiresIqc!: boolean;

  @Expose()
  @DateField({ description: 'Ngày chứng từ' })
  receiptDate!: Date;

  @Expose()
  @ClassFieldOptional(() => SupplierRefResDto, { nullable: true })
  supplier!: SupplierRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => BusinessPartnerRefResDto, {
    nullable: true,
    description:
      'Khách hàng gửi trả — chỉ có khi receiptType=RETURN gắn khách hàng',
  })
  partner!: BusinessPartnerRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => PurchaseRequestRefResDto, { nullable: true })
  purchaseRequest!: PurchaseRequestRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionOrderRefResDto, { nullable: true })
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @ClassField(() => PurchaseOrderRefResDto, {
    each: true,
    description:
      'PO của các dòng phiếu (một phiếu có thể gộp nhiều PO cùng NCC)',
  })
  purchaseOrders!: PurchaseOrderRefResDto[];

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @ClassField(() => FileResDto, {
    each: true,
    description: 'Ảnh/file đính kèm của phiếu, không gồm ảnh IQC',
  })
  files!: FileResDto[];

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'PO / Lý do nhập — chỉ có khi receiptType=OTHER hoặc RETURN',
  })
  reason!: string | null;

  @Expose()
  @ClassFieldOptional(() => InventoryReceiptItemResDto, { each: true })
  items!: InventoryReceiptItemResDto[];

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  confirmerBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  confirmedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  posterBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  postedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
