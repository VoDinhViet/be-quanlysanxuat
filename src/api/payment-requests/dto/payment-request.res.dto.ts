import { Exclude, Expose, Type } from 'class-transformer';

import { PaymentRequestStatus } from '../../../database/schemas/index.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { PurchaseOrderAmountsResDto } from '../../purchase-orders/dto/purchase-order-amounts.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { PaymentRequestItemResDto } from './payment-request-item.res.dto.js';
import { PaymentRequestPurchaseOrderRefResDto } from './payment-request-purchase-order-ref.res.dto.js';
import { PaymentRequestSupplierRefResDto } from './payment-request-supplier-ref.res.dto.js';

@Exclude()
export class PaymentRequestResDto extends PurchaseOrderAmountsResDto {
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
  @Type(() => Number)
  purchaseOrderTotalAmount!: number;

  @Expose()
  @Type(() => Number)
  requestedAmount!: number;

  @Expose()
  @Type(() => Number)
  extraCost!: number;

  @Expose()
  extraCostNote?: string | null;

  @Expose()
  @Type(() => Date)
  dueDate!: Date;

  @Expose()
  status!: PaymentRequestStatus;

  @Expose()
  @Type(() => PaymentRequestItemResDto)
  items!: PaymentRequestItemResDto[];

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];

  @Expose()
  note!: string | null;

  /** Số hóa đơn của NCC do người dùng nhập. */
  @Expose()
  supplierInvoiceNo!: string | null;

  /** Đánh dấu yêu cầu thanh toán gấp (PH-133). */
  @Expose()
  isUrgent!: boolean;

  /** Ghi chú chung của đơn mua, đọc trực tiếp từ PO nên đổi theo khi PO sửa ghi chú. */
  @Expose()
  purchaseOrderNote!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  createdBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => UserRefResDto)
  sentBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  sentAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  rejectedBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  rejectedAt!: Date | null;

  @Expose()
  rejectionReason!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  paidBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  paidAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  cancelledBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  cancelledAt!: Date | null;

  @Expose()
  cancellationReason!: string | null;
}
