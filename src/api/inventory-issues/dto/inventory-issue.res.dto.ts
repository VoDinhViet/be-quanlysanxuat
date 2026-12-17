import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../../database/schemas/index.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { OutboundOrderBusinessPartnerRefResDto } from '../../outbound-orders/dto/outbound-order-business-partner-ref.res.dto.js';
import { InventoryRequisitionRefResDto } from '../../inventory-requisitions/dto/inventory-requisition-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { InventoryIssueItemResDto } from './inventory-issue-item.res.dto.js';

@Exclude()
export class InventoryIssueResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  issueType!: InventoryIssueType;

  @Expose()
  status!: InventoryDocumentStatus;

  @Expose()
  @Type(() => Date)
  issueDate!: Date;

  @Expose()
  @Type(() => InventoryRequisitionRefResDto)
  requisition!: InventoryRequisitionRefResDto | null;

  @Expose()
  @Type(() => OutboundOrderBusinessPartnerRefResDto)
  outboundOrder!: OutboundOrderBusinessPartnerRefResDto | null;

  @Expose()
  @Type(() => ProductionOrderRefResDto)
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => DepartmentResDto)
  department!: DepartmentResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  requesterBy!: UserRefResDto | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => InventoryIssueItemResDto)
  items!: InventoryIssueItemResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  posterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  postedAt!: Date | null;

  @Expose()
  postNote!: string | null;

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];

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
