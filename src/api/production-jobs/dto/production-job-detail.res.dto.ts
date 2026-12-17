import { Exclude, Expose, Type } from 'class-transformer';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import { BusinessPartnerBaseResDto } from '../../business-partners/dto/business-partner-base.res.dto.js';
import { ItemFileResDto } from '../../items/dto/item-file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';
import { OrderSummaryResDto } from '../../orders/dto/order-summary.res.dto.js';

@Exclude()
export class ProductionJobDetailResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  productionOrderId!: string;

  @Expose()
  @Type(() => OrderSummaryResDto)
  order!: OrderSummaryResDto;

  @Expose()
  @Type(() => BusinessPartnerBaseResDto)
  partner!: BusinessPartnerBaseResDto | null;

  @Expose()
  ncrAction!: ProductionOrderNcrAction | null;

  @Expose()
  ncrId!: string | null;

  @Expose()
  ncrCode!: string | null;

  @Expose()
  itemId!: string;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto | null;

  @Expose()
  revision?: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  status!: ProductionJobStatus;

  @Expose()
  startedBy!: string | null;

  @Expose()
  @Type(() => Date)
  startedAt!: Date | null;

  @Expose()
  @Type(() => Date)
  snapshotLoadedAt!: Date | null;

  @Expose()
  @Type(() => Date)
  snapshotEditedAt!: Date | null;

  @Expose()
  operationsApprovedBy!: string | null;

  @Expose()
  @Type(() => Date)
  operationsApprovedAt!: Date | null;

  @Expose()
  @Type(() => Number)
  oqcRequestableQuantity!: number;

  @Expose()
  @Type(() => ItemFileResDto)
  productFiles!: ItemFileResDto[];

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
