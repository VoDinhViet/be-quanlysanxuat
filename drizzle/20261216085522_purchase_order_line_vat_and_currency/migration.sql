ALTER TABLE "purchase_orders" DROP CONSTRAINT "chk_purchase_orders_vat_percent";--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "vat_percent" numeric(7,4) DEFAULT '10' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN "vat_percent" numeric(7,4);--> statement-breakpoint
-- The order-level VAT moves to every line of that order before the old column is dropped.
UPDATE "purchase_order_items" SET "vat_percent" = "purchase_orders"."vat_percent" FROM "purchase_orders" WHERE "purchase_orders"."id" = "purchase_order_items"."purchase_order_id";--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "vat_percent" SET NOT NULL;--> statement-breakpoint
-- A supply's default rate is the one most used on its placed orders; never bought keeps 10.
UPDATE "items" SET "vat_percent" = "used"."vat_percent" FROM (
	SELECT "purchase_request_items"."item_id", mode() WITHIN GROUP (ORDER BY "purchase_orders"."vat_percent") AS "vat_percent"
	FROM "purchase_order_items"
	JOIN "purchase_orders" ON "purchase_orders"."id" = "purchase_order_items"."purchase_order_id"
	JOIN "purchase_request_items" ON "purchase_request_items"."id" = "purchase_order_items"."purchase_request_item_id"
	WHERE "purchase_orders"."status" = 'ORDERED'
	GROUP BY "purchase_request_items"."item_id"
) AS "used" WHERE "items"."id" = "used"."item_id";--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "currency" "currency" DEFAULT 'VND'::"currency" NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "exchange_rate" numeric(18,6) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" DROP COLUMN "vat_percent";--> statement-breakpoint
ALTER TABLE "inventory_receipt_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(18,4) USING "unit_price"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(18,4) USING "unit_price"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_quotation_item_suppliers" ALTER COLUMN "unit_price" SET DATA TYPE numeric(18,4) USING "unit_price"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "request_value" SET DATA TYPE numeric(18,4) USING "request_value"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "other_cost" SET DATA TYPE numeric(18,4) USING "other_cost"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "advance_payment_amount" SET DATA TYPE numeric(18,4) USING "advance_payment_amount"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "advance_payment_amount" SET DATA TYPE numeric(18,4) USING "advance_payment_amount"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "extra_cost" SET DATA TYPE numeric(18,4) USING "extra_cost"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "chk_items_vat_percent" CHECK (vat_percent >= 0 AND vat_percent <= 100);--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "chk_purchase_order_items_vat_percent" CHECK (vat_percent >= 0 AND vat_percent <= 100);