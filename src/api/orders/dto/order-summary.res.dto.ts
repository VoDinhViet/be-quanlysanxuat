import { PickType } from '@nestjs/swagger';

import { OrderBaseResDto } from './order-base.res.dto';

export class OrderSummaryResDto extends PickType(OrderBaseResDto, [
  'id',
  'code',
  'client',
  'orderDate',
  'dueDate',
  'buyerPoNo',
  'note',
] as const) {}
