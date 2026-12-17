import { Exclude, Expose } from 'class-transformer';

import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import {
  ClassField,
  BooleanField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { InventoryReceiptRefResDto } from '../../inventory-receipts/dto/inventory-receipt-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { PurchaseRequestBlockingDocumentResDto } from './purchase-request-blocking-document.res.dto.js';
import { PurchaseRequestItemResDto } from './purchase-request-item.res.dto.js';

@Exclude()
export class PurchaseRequestResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu đề xuất' })
  code!: string;

  @Expose()
  @DateField({ description: 'Ngày cần' })
  neededDate!: Date;

  @Expose()
  @EnumField(() => PurchaseRequestStatus)
  status!: PurchaseRequestStatus;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Ghi chú chung của phiếu',
  })
  note!: string | null;

  @Expose()
  @DateField({ description: 'Ngày tạo phiếu' })
  createdAt!: Date;

  @Expose()
  @ClassField(() => DepartmentResDto)
  department!: DepartmentResDto;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  requesterBy!: UserRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  senderBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  sentAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  approverBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  approvedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  rejecterBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  rejectedAt!: Date | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  rejectionReason!: string | null;

  @Expose()
  @DateFieldOptional({
    nullable: true,
    description: 'Lúc lưu trữ; null = đang dùng',
  })
  archivedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  archiverBy!: UserRefResDto | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  archiveReason!: string | null;

  @Expose()
  @BooleanField({
    description:
      'Lưu trữ được ngay: chưa lưu trữ, không Chờ duyệt, và không còn dòng trong báo giá/đơn đặt hàng mở',
  })
  canArchive!: boolean;

  @Expose()
  @ClassFieldOptional(() => PurchaseRequestBlockingDocumentResDto, {
    each: true,
    description:
      'Báo giá / đơn đặt hàng NCC đang giữ dòng của đề xuất đã duyệt, làm chưa lưu trữ được',
  })
  archiveBlockedBy!: PurchaseRequestBlockingDocumentResDto[];

  @Expose()
  @ClassFieldOptional(() => ProductionOrderRefResDto, { nullable: true })
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => PurchaseRequestItemResDto, { each: true })
  items!: PurchaseRequestItemResDto[];

  @Expose()
  @ClassFieldOptional(() => InventoryReceiptRefResDto, {
    each: true,
    description: 'Phiếu nhập kho đã trỏ vào đề xuất này',
  })
  receipts!: InventoryReceiptRefResDto[];
}
