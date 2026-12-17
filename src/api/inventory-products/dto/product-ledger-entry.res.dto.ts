import { Exclude, Expose, Type } from 'class-transformer';

import { InventoryIssueRefResDto } from '../../inventory-issues/dto/inventory-issue-ref.res.dto.js';
import { InventoryReceiptRefResDto } from '../../inventory-receipts/dto/inventory-receipt-ref.res.dto.js';
import { OrderRefResDto } from '../../orders/dto/order-ref.res.dto.js';
import { OutboundOrderRefResDto } from '../../outbound-orders/dto/outbound-order-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

/** Một dòng sổ cái (thẻ kho) của một thành phẩm. Không trả sẵn "loại giao dịch": FE tự phân loại
 * từ `quantity` (dấu) + `inventoryReceipt.receiptType`/`inventoryIssue.issueType`. Bút toán từ
 * phiếu điều chỉnh hoặc trả NCC không có cả hai (đều `null`). Xem `docs/CODEMAPS/inventory.md`. */
@Exclude()
export class ProductLedgerEntryResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => Date)
  transactionDate!: Date;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  balanceAfter!: number;

  @Expose()
  @Type(() => InventoryReceiptRefResDto)
  inventoryReceipt!: InventoryReceiptRefResDto | null;

  @Expose()
  @Type(() => InventoryIssueRefResDto)
  inventoryIssue!: InventoryIssueRefResDto | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => OrderRefResDto)
  order!: OrderRefResDto | null;

  @Expose()
  @Type(() => OutboundOrderRefResDto)
  outboundOrder!: OutboundOrderRefResDto | null;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;
}
