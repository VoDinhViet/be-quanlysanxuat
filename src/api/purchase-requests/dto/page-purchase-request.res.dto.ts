import { Exclude, Expose } from 'class-transformer';

import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { ProductionOrderRefResDto } from '../../production-orders/dto/production-order-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PagePurchaseRequestResDto {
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
  @DateField({ description: 'Ngày tạo phiếu' })
  createdAt!: Date;

  @Expose()
  @DateFieldOptional({
    nullable: true,
    description: 'Lúc lưu trữ; null = đang dùng',
  })
  archivedAt!: Date | null;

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
  @StringFieldOptional({
    nullable: true,
    description:
      'Ghi chú / lý do đề xuất — cột "PO liên quan / Lý do" hiển thị khi đề xuất không gắn LSX (productionOrder null)',
  })
  note!: string | null;

  @Expose()
  @ClassFieldOptional(() => ProductionOrderRefResDto, { nullable: true })
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  productionJob!: ProductionJobRefResDto | null;
}
