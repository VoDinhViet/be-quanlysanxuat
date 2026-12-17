import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../../database/schemas/index.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { InventoryIssueRefResDto } from '../../inventory-issues/dto/inventory-issue-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { InventoryRequisitionItemResDto } from './inventory-requisition-item.res.dto.js';
import { RequisitionProductionOrderResDto } from './requisition-production-order.res.dto.js';

@Exclude()
export class InventoryRequisitionResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => Date)
  requisitionDate!: Date;

  @Expose()
  type!: InventoryRequisitionType;

  @Expose()
  status!: InventoryRequisitionStatus;

  @Expose()
  @Type(() => DepartmentResDto)
  department!: DepartmentResDto | null;

  @Expose()
  @Type(() => RequisitionProductionOrderResDto)
  productionOrder!: RequisitionProductionOrderResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  reason!: string | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => InventoryIssueRefResDto)
  inventoryIssue!: InventoryIssueRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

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
  @Type(() => UserRefResDto)
  issuerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  issuedAt!: Date | null;

  @Expose()
  @Type(() => InventoryRequisitionItemResDto)
  items!: InventoryRequisitionItemResDto[];

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
