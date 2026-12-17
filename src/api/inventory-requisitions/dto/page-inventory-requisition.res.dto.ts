import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../../database/schemas/index.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { RequisitionProductionOrderResDto } from './requisition-production-order.res.dto.js';

@Exclude()
export class PageInventoryRequisitionResDto {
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
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
