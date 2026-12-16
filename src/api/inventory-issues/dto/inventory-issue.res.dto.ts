import { Exclude, Expose } from 'class-transformer';

import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../../database/schemas/index.js';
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
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu' })
  code!: string;

  @Expose()
  @EnumField(() => InventoryIssueType)
  issueType!: InventoryIssueType;

  @Expose()
  @EnumField(() => InventoryDocumentStatus)
  status!: InventoryDocumentStatus;

  @Expose()
  @DateField({ description: 'Ngày chứng từ' })
  issueDate!: Date;

  @Expose()
  @ClassFieldOptional(() => InventoryRequisitionRefResDto, { nullable: true })
  requisition!: InventoryRequisitionRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => OutboundOrderBusinessPartnerRefResDto, {
    nullable: true,
  })
  outboundOrder!: OutboundOrderBusinessPartnerRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionOrderRefResDto, { nullable: true })
  productionOrder!: ProductionOrderRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => DepartmentResDto, { nullable: true })
  department!: DepartmentResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  requesterBy!: UserRefResDto | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @ClassFieldOptional(() => InventoryIssueItemResDto, { each: true })
  items!: InventoryIssueItemResDto[];

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  posterBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  postedAt!: Date | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú xác nhận xuất' })
  postNote!: string | null;

  @Expose()
  @ClassField(() => FileResDto, {
    each: true,
    description: 'Ảnh/file bằng chứng lúc xác nhận xuất',
  })
  files!: FileResDto[];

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
