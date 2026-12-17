import { Exclude, Expose, Type } from 'class-transformer';

import {
  Currency,
  PaymentRequestStatus,
} from '../../../database/schemas/index.js';
import { PaymentRequestPurchaseOrderRefResDto } from './payment-request-purchase-order-ref.res.dto.js';
import { PaymentRequestSupplierRefResDto } from './payment-request-supplier-ref.res.dto.js';

@Exclude()
export class PagePaymentRequestResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => PaymentRequestPurchaseOrderRefResDto)
  purchaseOrder!: PaymentRequestPurchaseOrderRefResDto;

  @Expose()
  @Type(() => PaymentRequestSupplierRefResDto)
  supplier!: PaymentRequestSupplierRefResDto;

  @Expose()
  currency!: Currency;

  @Expose()
  @Type(() => Number)
  exchangeRate!: number;

  @Expose()
  @Type(() => Number)
  purchaseOrderTotalAmount!: number;

  @Expose()
  @Type(() => Number)
  advancePaymentAmount!: number;

  @Expose()
  @Type(() => Number)
  requestedAmount!: number;

  @Expose()
  @Type(() => Number)
  extraCost!: number;

  @Expose()
  extraCostNote?: string | null;

  @Expose()
  supplierInvoiceNo!: string | null;

  @Expose()
  isUrgent!: boolean;

  @Expose()
  status!: PaymentRequestStatus;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
