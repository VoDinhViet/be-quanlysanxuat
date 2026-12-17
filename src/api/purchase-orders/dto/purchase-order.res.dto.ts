import { Exclude, Expose, Type } from 'class-transformer';

import {
  PaymentTerm,
  PurchaseOrderStatus,
  PurchaseQuotationStatus,
} from '../../../database/schemas/index.js';
import { QuotationRefResDto } from '../../purchase-quotations/dto/quotation-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { PurchaseOrderProgress } from '../purchase-orders.constant.js';
import { PurchaseOrderAmountsResDto } from './purchase-order-amounts.res.dto.js';
import { PurchaseOrderItemResDto } from './purchase-order-item.res.dto.js';

@Exclude()
export class OrderBlockerResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;
}

@Exclude()
export class PurchaseOrderResDto extends PurchaseOrderAmountsResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  status!: PurchaseOrderStatus;

  @Expose()
  @Type(() => Date)
  orderDate!: Date;

  @Expose()
  @Type(() => Date)
  expectedDate!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  assignedUser!: UserRefResDto | null;

  @Expose()
  paymentTerm!: PaymentTerm | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Number)
  totalAmount!: number;

  @Expose()
  @Type(() => Number)
  earlyCloseTotalAmount!: number | null;

  @Expose()
  @Type(() => Number)
  balanceDue!: number;

  @Expose()
  @Type(() => QuotationRefResDto)
  quotation!: QuotationRefResDto | null;

  @Expose()
  quotationStatus!: PurchaseQuotationStatus | null;

  @Expose()
  canReopenQuotation!: boolean;

  @Expose()
  @Type(() => OrderBlockerResDto)
  reopenBlockedBy!: OrderBlockerResDto[];

  @Expose()
  @Type(() => PurchaseOrderItemResDto)
  items!: PurchaseOrderItemResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  ordererBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  orderedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  cancellerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  cancelledAt!: Date | null;

  @Expose()
  cancellationReason!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  closerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  closedAt!: Date | null;

  @Expose()
  closureReason!: string | null;

  @Expose()
  progress!: PurchaseOrderProgress;

  @Expose()
  canClose!: boolean;

  @Expose()
  @Type(() => OrderBlockerResDto)
  closeBlockedBy!: OrderBlockerResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
