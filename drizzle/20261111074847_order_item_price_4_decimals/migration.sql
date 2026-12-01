-- Đơn giá và thành tiền dòng đơn hàng lưu tới 4 số lẻ (trước là 2). Mở rộng số lẻ nên giá trị cũ
-- giữ nguyên; tổng tiền, chiết khấu, VAT của đơn vẫn 2 số lẻ.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(18, 4);
--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "line_total" SET DATA TYPE numeric(18, 4);
