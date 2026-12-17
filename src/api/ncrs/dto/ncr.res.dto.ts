import { Exclude, Expose, Type } from 'class-transformer';

import {
  NcrOriginType,
  NcrStatus,
  NcrType,
} from '../../../database/schemas/index.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class NcrDepartmentResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class NcrOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;
}

@Exclude()
export class NcrResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  type!: NcrType;

  @Expose()
  originType!: NcrOriginType;

  @Expose()
  status!: NcrStatus;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @Type(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto | null;

  @Expose()
  @Type(() => NcrOrderResDto)
  order!: NcrOrderResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => NcrDepartmentResDto)
  department!: NcrDepartmentResDto | null;

  @Expose()
  @Type(() => Number)
  ngQty!: number;

  @Expose()
  @Type(() => Number)
  reworkQty!: number;

  @Expose()
  @Type(() => Number)
  remakeQty!: number;

  @Expose()
  defectDescription!: string | null;

  @Expose()
  rootCause!: string | null;

  @Expose()
  correctiveAction!: string | null;

  @Expose()
  preventiveAction!: string | null;

  @Expose()
  rejectionReason!: string | null;

  @Expose()
  @Type(() => Date)
  approvedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  approverBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
