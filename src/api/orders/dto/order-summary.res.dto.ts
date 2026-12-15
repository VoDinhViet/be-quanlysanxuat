import { PickType } from '@nestjs/swagger';

import { OrderBaseResDto } from './order-base.res.dto.js';

export class OrderSummaryResDto extends PickType(OrderBaseResDto, [
  'id',
  'code',
  'customer',
  'orderDate',
  'dueDate',
  'buyerPoNo',
  'note',
] as const) {}
