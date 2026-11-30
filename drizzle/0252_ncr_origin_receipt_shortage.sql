-- NCR sinh từ phiếu nhập thành phẩm kho đếm thiếu so với số OQC đạt: nguồn mới `RECEIPT` và cột nối
-- tới phiếu nhập. `ADD VALUE` không dùng được trong cùng giao dịch nên migration này chỉ khai báo.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
ALTER TYPE "public"."ncr_origin_type" ADD VALUE IF NOT EXISTS 'RECEIPT' BEFORE 'MANUAL';
--> statement-breakpoint
ALTER TABLE "ncrs" ADD COLUMN "inventory_receipt_id" uuid;
--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_inventory_receipt_id_inventory_receipts_id_fk" FOREIGN KEY ("inventory_receipt_id") REFERENCES "public"."inventory_receipts"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_ncrs_inventory_receipt_id" ON "ncrs" USING btree ("inventory_receipt_id");
