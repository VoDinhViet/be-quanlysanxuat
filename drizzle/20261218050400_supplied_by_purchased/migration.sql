-- Gộp nguồn hàng của BOM, Job và phiếu nhập kho vào một enum `supplied_by_party` (PURCHASED | PARTNER).
-- Đổi tên giá trị và ép kiểu tại chỗ để giữ dữ liệu: COMPANY → PURCHASED, PARTNER giữ nguyên.
-- Không tương thích ngược: bản cũ còn đọc `inventory_receipts.asset_type`; deploy cùng web.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TYPE "supplied_by_party" RENAME VALUE 'COMPANY' TO 'PURCHASED';--> statement-breakpoint
ALTER TABLE "inventory_receipts" ALTER COLUMN "asset_type" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "inventory_receipts" ALTER COLUMN "asset_type" SET DATA TYPE "supplied_by_party" USING (CASE "asset_type"::text WHEN 'COMPANY' THEN 'PURCHASED' ELSE "asset_type"::text END)::"supplied_by_party";--> statement-breakpoint
ALTER TABLE "inventory_receipts" RENAME COLUMN "asset_type" TO "supplied_by";--> statement-breakpoint
ALTER TABLE "inventory_receipts" ALTER COLUMN "supplied_by" SET DEFAULT 'PURCHASED'::"supplied_by_party";--> statement-breakpoint
DROP TYPE "inventory_receipt_asset_type";
