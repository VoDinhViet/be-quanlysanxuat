import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { PurchaseOrderResDto } from '../../purchase-orders/dto/purchase-order.res.dto.js';

@Exclude()
export class PaymentRequestPurchaseOrderRefResDto extends PickType(
  PurchaseOrderResDto,
  [
    'id',
    'code',
    'orderDate',
    'paymentTerm',
    'expectedDate',
    'assignedUser',
  ] as const,
) {}
