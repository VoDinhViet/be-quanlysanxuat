import { Exclude, Expose, Type } from 'class-transformer';

import {
  Currency,
  PaymentTerm,
  PurchaseOrderStatus,
} from '../../../database/schemas/index.js';
import { PurchaseRequestRefResDto } from '../../purchase-requests/dto/purchase-request-ref.res.dto.js';
import { QuotationRefResDto } from '../../purchase-quotations/dto/quotation-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { PurchaseOrderProgress } from '../purchase-orders.constant.js';

@Exclude()
export class PagePurchaseOrderResDto {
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
  @Type(() => Number)
  itemCount!: number;

  @Expose()
  currency!: Currency;

  @Expose()
  @Type(() => Number)
  exchangeRate!: number;

  @Expose()
  @Type(() => Number)
  totalAmount!: number;

  @Expose()
  progress!: PurchaseOrderProgress;

  @Expose()
  @Type(() => PurchaseRequestRefResDto)
  purchaseRequests!: PurchaseRequestRefResDto[];

  @Expose()
  @Type(() => QuotationRefResDto)
  quotation!: QuotationRefResDto | null;

  @Expose()
  @Type(() => Date)
  closedAt!: Date | null;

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
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
