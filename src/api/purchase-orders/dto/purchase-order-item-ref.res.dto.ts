import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { PurchaseOrderItemResDto } from './purchase-order-item.res.dto.js';

@Exclude()
export class PurchaseOrderItemRefResDto extends PickType(
  PurchaseOrderItemResDto,
  ['id', 'quantity', 'vatPercent'] as const,
) {}
