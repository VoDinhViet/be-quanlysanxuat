import { Exclude, Expose } from 'class-transformer';

import {
  InventoryDocumentStatus,
  InventoryReceiptAssetType,
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../../database/schemas';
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
} from '../../../decorators/field.decorators';
import { ClientRefResDto } from '../../clients/dto/client-ref.res.dto';
import { FileResDto } from '../../files/dto/file.res.dto';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto';
import { PurchaseOrderRefResDto } from '../../purchase-orders/dto/purchase-order-ref.res.dto';
import { PurchaseRequestRefResDto } from '../../purchase-requests/dto/purchase-request-ref.res.dto';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto';
import { InventoryReceiptItemResDto } from './inventory-receipt-item.res.dto';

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
  @ClassFieldOptional(() => ClientRefResDto, {
    nullable: true,
    description:
      'Khách hàng gửi trả — chỉ có khi receiptType=RETURN gắn khách hàng',
  })
  client!: ClientRefResDto | null;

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
  @ClassFieldOptional(() => PurchaseOrderRefResDto, {
    nullable: true,
    description:
      'PO đầu tiên trong `purchaseOrders`; giữ tới khi giao diện chuyển sang mảng',
  })
  purchaseOrder!: PurchaseOrderRefResDto | null;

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
