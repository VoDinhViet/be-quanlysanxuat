import { Exclude, Expose, Type } from 'class-transformer';

import {
  ProductionOrderSourceType,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import { OrderSummaryResDto } from '../../orders/dto/order-summary.res.dto.js';

@Exclude()
export class ProductionOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string | null;

  @Expose()
  @Type(() => OrderSummaryResDto)
  order!: OrderSummaryResDto;

  @Expose()
  status!: ProductionOrderStatus;

  @Expose()
  sourceType!: ProductionOrderSourceType;

  @Expose()
  ncrCode!: string | null;

  @Expose()
  productionOrderNote!: string | null;
}
