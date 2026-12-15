import { PickType } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';

import { PurchaseOrderResDto } from './purchase-order.res.dto.js';

@Exclude()
export class PurchaseOrderRefResDto extends PickType(PurchaseOrderResDto, [
  'id',
  'code',
] as const) {}
