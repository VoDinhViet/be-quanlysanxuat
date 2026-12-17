import { Exclude, Expose, Type } from 'class-transformer';

import {
  ProductionOrderSourceType,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import { OrderSummaryResDto } from '../../orders/dto/order-summary.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ProductionOrderItemResDto } from './production-order-item.res.dto.js';

@Exclude()
export class ProductionOrderDetailResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string | null;

  @Expose()
  status!: ProductionOrderStatus;

  @Expose()
  sourceType!: ProductionOrderSourceType;

  @Expose()
  ncrCode!: string | null;

  @Expose()
  ncrId!: string | null;

  @Expose()
  @Type(() => Date)
  approvedAt!: Date | null;

  @Expose()
  @Type(() => OrderSummaryResDto)
  order!: OrderSummaryResDto;

  @Expose()
  @Type(() => FileResDto)
  signedFile!: FileResDto | null;

  @Expose()
  productionOrderNote!: string | null;

  @Expose()
  @Type(() => Number)
  allowedNgPercent!: number | null;

  @Expose()
  @Type(() => Number)
  allowedNgQuantity!: number | null;

  @Expose()
  @Type(() => ProductionOrderItemResDto)
  items!: ProductionOrderItemResDto[];
}
