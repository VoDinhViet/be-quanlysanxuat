import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { PurchaseOrderResDto } from './purchase-order.res.dto.js';

@Exclude()
export class PurchaseOrderRefResDto extends PickType(PurchaseOrderResDto, [
  'id',
  'code',
] as const) {}
