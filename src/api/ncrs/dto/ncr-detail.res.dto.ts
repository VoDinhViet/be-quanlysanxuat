import { Exclude, Expose, Type } from 'class-transformer';

import {
  NcrCostKind,
  NcrLogAction,
  ProductionOrderNcrAction,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemImageRefResDto } from '../../items/dto/item-image-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { NcrResDto } from './ncr.res.dto.js';
import { NcrOqcRefResDto, NcrRefResDto } from './ncr-trace.res.dto.js';

@Exclude()
export class NcrCostLineResDto {
  @Expose()
  id!: string;

  @Expose()
  kind!: NcrCostKind;

  @Expose()
  description!: string;

  @Expose()
  itemId!: string | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  unitPrice!: number;

  @Expose()
  @Type(() => Number)
  amount!: number;

  @Expose()
  isSuggested!: boolean;
}

@Exclude()
export class NcrProductionOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  ncrAction!: ProductionOrderNcrAction;

  @Expose()
  status!: ProductionOrderStatus;
}

@Exclude()
export class NcrLogResDto {
  @Expose()
  id!: string;

  @Expose()
  action!: NcrLogAction;

  @Expose()
  content!: string;

  @Expose()
  @Type(() => UserRefResDto)
  performerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}

@Exclude()
export class NcrDetailResDto extends NcrResDto {
  @Expose()
  @Type(() => ItemImageRefResDto)
  declare item: ItemImageRefResDto;

  @Expose()
  reworkOperationIds!: string[];

  @Expose()
  @Type(() => NcrCostLineResDto)
  costLines!: NcrCostLineResDto[];

  @Expose()
  @Type(() => Number)
  totalCost!: number;

  @Expose()
  @Type(() => NcrProductionOrderResDto)
  productionOrders!: NcrProductionOrderResDto[];

  @Expose()
  @Type(() => NcrLogResDto)
  logs!: NcrLogResDto[];

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];

  @Expose()
  @Type(() => NcrOqcRefResDto)
  qualityInspection!: NcrOqcRefResDto | null;

  @Expose()
  @Type(() => NcrRefResDto)
  parentNcr!: NcrRefResDto | null;

  @Expose()
  @Type(() => NcrRefResDto)
  childNcrs!: NcrRefResDto[];

  @Expose()
  @Type(() => NcrOqcRefResDto)
  reinspections!: NcrOqcRefResDto[];
}
