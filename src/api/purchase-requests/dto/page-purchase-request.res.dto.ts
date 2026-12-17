import { Exclude, Expose, Type } from 'class-transformer';

import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PagePurchaseRequestResDto {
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
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  archivedAt!: Date | null;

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
  note!: string | null;

  @Expose()
  @Type(() => ProductionOrderRefResDto)
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;
}
