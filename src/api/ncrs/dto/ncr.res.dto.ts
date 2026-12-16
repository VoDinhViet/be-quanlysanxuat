import { Exclude, Expose } from 'class-transformer';

import {
  NcrOriginType,
  NcrStatus,
  NcrType,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class NcrDepartmentResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField()
  code!: string;

  @Expose()
  @StringField()
  name!: string;
}

@Exclude()
export class NcrOrderResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField()
  code!: string;
}

@Exclude()
export class NcrResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã NCR' })
  code!: string;

  @Expose()
  @EnumField(() => NcrType)
  type!: NcrType;

  @Expose()
  @EnumField(() => NcrOriginType)
  originType!: NcrOriginType;

  @Expose()
  @EnumField(() => NcrStatus)
  status!: NcrStatus;

  @Expose()
  @ClassField(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @ClassFieldOptional(() => BusinessPartnerRefResDto, { nullable: true })
  partner!: BusinessPartnerRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => NcrOrderResDto, { nullable: true })
  order!: NcrOrderResDto | null;

  @Expose()
  @ClassFieldOptional(() => ProductionJobRefResDto, { nullable: true })
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => NcrDepartmentResDto, { nullable: true })
  department!: NcrDepartmentResDto | null;

  @Expose()
  @NumberField({ description: 'SL hàng lỗi' })
  ngQty!: number;

  @Expose()
  @NumberField({ description: 'SL sửa chữa' })
  reworkQty!: number;

  @Expose()
  @NumberField({ description: 'SL làm mới' })
  remakeQty!: number;

  @Expose()
  @StringFieldOptional({ nullable: true })
  defectDescription!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  rootCause!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  correctiveAction!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  preventiveAction!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  rejectionReason!: string | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  approvedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  approverBy!: UserRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;
}
