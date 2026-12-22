CREATE TYPE "payment_request_item_type" AS ENUM('RECEIPT', 'SUPPLIER_RETURN', 'RECEIPT_CORRECTION', 'OTHER_COST', 'ADVANCE_PAYMENT');--> statement-breakpoint
ALTER TYPE "payment_request_log_action" ADD VALUE 'ITEMS_CHANGED';--> statement-breakpoint
CREATE TABLE "payment_request_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"payment_request_id" uuid NOT NULL,
	"item_type" "payment_request_item_type" NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"inventory_receipt_id" uuid,
	"inventory_receipt_item_id" uuid,
	"supplier_return_id" uuid,
	"billed_quantity" numeric(18,4),
	"unit_price" numeric(18,4),
	"vat_percent" numeric(7,4),
	"subtotal" numeric(18,4) DEFAULT '0' NOT NULL,
	"vat_amount" numeric(18,4) DEFAULT '0' NOT NULL,
	"amount" numeric(18,4) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_requests" DROP CONSTRAINT "payment_requests_purchase_order_id_unique";--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "currency" "currency" DEFAULT 'VND'::"currency" NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "exchange_rate" numeric(18,6) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "purchase_order_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_payment_request_items_payment_request_id" ON "payment_request_items" ("payment_request_id");--> statement-breakpoint
CREATE INDEX "idx_payment_request_items_purchase_order_id" ON "payment_request_items" ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "idx_payment_request_items_inventory_receipt_id" ON "payment_request_items" ("inventory_receipt_id");--> statement-breakpoint
CREATE INDEX "idx_payment_request_items_inventory_receipt_item_id" ON "payment_request_items" ("inventory_receipt_item_id");--> statement-breakpoint
CREATE INDEX "idx_payment_request_items_supplier_return_id" ON "payment_request_items" ("supplier_return_id");--> statement-breakpoint
CREATE INDEX "idx_payment_requests_supplier_id" ON "payment_requests" ("supplier_id");--> statement-breakpoint
CREATE INDEX "idx_payment_requests_purchase_order_id" ON "payment_requests" ("purchase_order_id");--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_R5KNyE1TVOg2_fkey" FOREIGN KEY ("payment_request_id") REFERENCES "payment_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_purchase_order_id_purchase_orders_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_lcb1aesqSG6g_fkey" FOREIGN KEY ("inventory_receipt_id") REFERENCES "inventory_receipts"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_U8RJuX4LKPEA_fkey" FOREIGN KEY ("inventory_receipt_item_id") REFERENCES "inventory_receipt_items"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_5O6FEs3qBmTC_fkey" FOREIGN KEY ("supplier_return_id") REFERENCES "supplier_returns"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_supplier_id_suppliers_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT;--> statement-breakpoint
-- Chuyển YCTT của mô hình một PO một phiếu sang dòng. Chạy lại được: chỉ đụng YCTT chưa có dòng.
UPDATE "payment_requests" pr
SET "supplier_id" = po."supplier_id", "currency" = po."currency", "exchange_rate" = po."exchange_rate"
FROM "purchase_orders" po
WHERE po."id" = pr."purchase_order_id" AND pr."supplier_id" IS NULL;
--> statement-breakpoint
-- Bản cũ chốt số tiền lúc sinh (hoặc tạo lại) YCTT, nên chỉ lấy phiếu nhập và phiếu trả ghi sổ tới lúc đó;
-- hàng nhập sau còn được đề nghị, hàng trả sau thành khoản trừ ở YCTT kế tiếp. Cộng 1 phút vì `posted_at` của
-- phiếu kích hoạt lấy giờ ứng dụng, muộn hơn `now()` của transaction ghi log.
-- Làm tròn luỹ kế theo dòng PO để Σ dòng phiếu khớp số tiền cũ (làm tròn một lần trên tổng SL).
WITH request_snapshots AS (
	SELECT pr."id", pr."purchase_order_id", coalesce(max(log."created_at"), pr."created_at") + interval '1 minute' AS snapshot_at
	FROM "payment_requests" pr
	LEFT JOIN "payment_request_logs" log ON log."payment_request_id" = pr."id" AND log."action" = 'CREATED'
	WHERE NOT EXISTS (SELECT 1 FROM "payment_request_items" i WHERE i."payment_request_id" = pr."id")
	GROUP BY pr."id"
), receipt_lines AS (
	SELECT pr."id" AS payment_request_id, po."id" AS purchase_order_id, poi."id" AS purchase_order_item_id,
		ri."id" AS receipt_item_id, ri."receipt_id", coalesce(r."posted_at", r."created_at") AS posted_at,
		coalesce(poi."unit_price", 0) AS unit_price, poi."vat_percent",
		CASE po."currency" WHEN 'VND' THEN 2 ELSE 4 END AS decimals,
		round(
			CASE WHEN poi."quotation_unit" IS NULL THEN ri."quantity"
			ELSE coalesce(ri."quotation_quantity", coalesce(poi."quotation_quantity", 0) * ri."quantity" / poi."quantity")
			END * greatest(ri."quantity" - coalesce(returned."quantity", 0), 0) / ri."quantity",
			4
		) AS billed_quantity
	FROM request_snapshots pr
	JOIN "purchase_orders" po ON po."id" = pr."purchase_order_id"
	JOIN "purchase_order_items" poi ON poi."purchase_order_id" = po."id"
	JOIN "inventory_receipt_items" ri ON ri."purchase_order_item_id" = poi."id"
	JOIN "inventory_receipts" r ON r."id" = ri."receipt_id" AND r."status" = 'POSTED'
		AND coalesce(r."posted_at", r."created_at") <= pr.snapshot_at
	LEFT JOIN LATERAL (
		SELECT sum(sr."quantity") AS quantity FROM "supplier_returns" sr
		WHERE sr."inventory_receipt_item_id" = ri."id" AND sr."status" = 'POSTED'
			AND sr."posted_at" <= pr.snapshot_at
	) returned ON true
), cumulative AS (
	SELECT *, sum(billed_quantity) OVER (
		PARTITION BY payment_request_id, purchase_order_item_id ORDER BY posted_at, receipt_item_id
	) AS running_quantity
	FROM receipt_lines
), priced AS (
	SELECT *,
		round(running_quantity * unit_price, decimals) - round((running_quantity - billed_quantity) * unit_price, decimals) AS subtotal,
		round(round(running_quantity * unit_price, decimals) * vat_percent / 100, decimals)
			- round(round((running_quantity - billed_quantity) * unit_price, decimals) * vat_percent / 100, decimals) AS vat_amount
	FROM cumulative
)
INSERT INTO "payment_request_items" ("payment_request_id", "item_type", "purchase_order_id", "inventory_receipt_id",
	"inventory_receipt_item_id", "billed_quantity", "unit_price", "vat_percent", "subtotal", "vat_amount", "amount")
SELECT payment_request_id, 'RECEIPT', purchase_order_id, receipt_id, receipt_item_id, billed_quantity, unit_price,
	vat_percent, subtotal, vat_amount, subtotal + vat_amount
FROM priced
WHERE billed_quantity > 0;
--> statement-breakpoint
INSERT INTO "payment_request_items" ("payment_request_id", "item_type", "purchase_order_id", "amount")
SELECT pr."id", 'OTHER_COST', po."id", po."other_cost"
FROM "payment_requests" pr
JOIN "purchase_orders" po ON po."id" = pr."purchase_order_id"
WHERE po."other_cost" > 0
	AND NOT EXISTS (SELECT 1 FROM "payment_request_items" i WHERE i."payment_request_id" = pr."id" AND i."item_type" = 'OTHER_COST');
--> statement-breakpoint
INSERT INTO "payment_request_items" ("payment_request_id", "item_type", "purchase_order_id", "amount")
SELECT pr."id", 'ADVANCE_PAYMENT', pr."purchase_order_id", -least(pr."advance_payment_amount", goods."amount")
FROM "payment_requests" pr
JOIN LATERAL (
	SELECT coalesce(sum(i."amount"), 0) AS amount FROM "payment_request_items" i WHERE i."payment_request_id" = pr."id"
) goods ON true
WHERE pr."purchase_order_id" IS NOT NULL AND least(pr."advance_payment_amount", goods."amount") > 0
	AND NOT EXISTS (SELECT 1 FROM "payment_request_items" i WHERE i."payment_request_id" = pr."id" AND i."item_type" = 'ADVANCE_PAYMENT');
