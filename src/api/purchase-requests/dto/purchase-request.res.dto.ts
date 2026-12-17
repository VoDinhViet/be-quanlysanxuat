import { Exclude, Expose, Type } from 'class-transformer';

import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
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
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => Date)
  neededDate!: Date;

  @Expose()
  status!: PurchaseRequestStatus;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => DepartmentResDto)
  department!: DepartmentResDto;

  @Expose()
  @Type(() => UserRefResDto)
  requesterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  senderBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  sentAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  approverBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  approvedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  rejecterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  rejectedAt!: Date | null;

  @Expose()
  rejectionReason!: string | null;

  @Expose()
  @Type(() => Date)
  archivedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  archiverBy!: UserRefResDto | null;

  @Expose()
  archiveReason!: string | null;

  @Expose()
  canArchive!: boolean;

  @Expose()
  @Type(() => PurchaseRequestBlockingDocumentResDto)
  archiveBlockedBy!: PurchaseRequestBlockingDocumentResDto[];

  @Expose()
  @Type(() => ProductionOrderRefResDto)
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => PurchaseRequestItemResDto)
  items!: PurchaseRequestItemResDto[];

  @Expose()
  @Type(() => InventoryReceiptRefResDto)
  receipts!: InventoryReceiptRefResDto[];
}
