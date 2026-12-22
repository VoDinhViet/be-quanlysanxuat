CREATE TYPE "stock_quality_status" AS ENUM('OK', 'NG');--> statement-breakpoint
ALTER TABLE "quality_inspection_results" RENAME COLUMN "sort_ok_qty" TO "ok_qty";--> statement-breakpoint
ALTER TABLE "quality_inspection_results" RENAME COLUMN "sort_ng_qty" TO "ng_qty";--> statement-breakpoint
ALTER TABLE "quality_inspections" RENAME COLUMN "sort_ok_qty" TO "ok_qty";--> statement-breakpoint
ALTER TABLE "quality_inspections" RENAME COLUMN "sort_ng_qty" TO "ng_qty";--> statement-breakpoint
ALTER TABLE "inventory_balances" DROP CONSTRAINT "inventory_balances_item_id_unique";--> statement-breakpoint
ALTER TABLE "outbound_order_items" DROP CONSTRAINT "chk_outbound_order_items_quantity_positive";--> statement-breakpoint
ALTER TABLE "quality_inspection_results" DROP CONSTRAINT "chk_quality_inspection_results_sort_qty_total";--> statement-breakpoint
ALTER TABLE "quality_inspection_results" DROP CONSTRAINT "chk_quality_inspection_results_sort_qty_pair";--> statement-breakpoint
ALTER TABLE "quality_inspection_results" DROP CONSTRAINT "chk_quality_inspection_results_sort_qty_requires_sort";--> statement-breakpoint
ALTER TABLE "quality_inspections" DROP CONSTRAINT "chk_quality_inspections_sort_qty_pair";--> statement-breakpoint
ALTER TABLE "quality_inspections" DROP CONSTRAINT "chk_quality_inspections_sort_qty_requires_sort";--> statement-breakpoint
ALTER TABLE "quality_inspections" DROP CONSTRAINT "chk_quality_inspections_sort_qty_total";--> statement-breakpoint
ALTER TABLE "inventory_adjustment_items" ADD COLUMN "quality_status" "stock_quality_status" DEFAULT 'OK'::"stock_quality_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD COLUMN "quality_status" "stock_quality_status" DEFAULT 'OK'::"stock_quality_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_issue_items" ADD COLUMN "quality_status" "stock_quality_status" DEFAULT 'OK'::"stock_quality_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_receipt_items" ADD COLUMN "quality_status" "stock_quality_status" DEFAULT 'OK'::"stock_quality_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD COLUMN "quality_status" "stock_quality_status" DEFAULT 'OK'::"stock_quality_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "outbound_order_items" ADD COLUMN "ng_quantity" numeric(18,4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "uq_inventory_balances_item_quality_status" UNIQUE("item_id","quality_status");--> statement-breakpoint
ALTER TABLE "inventory_adjustment_items" DROP CONSTRAINT "uq_inventory_adjustment_items_adjustment_item";--> statement-breakpoint
ALTER TABLE "inventory_adjustment_items" ADD CONSTRAINT "uq_inventory_adjustment_items_adjustment_item" UNIQUE("adjustment_id","item_id","quality_status");--> statement-breakpoint
ALTER TABLE "outbound_order_items" ADD CONSTRAINT "chk_outbound_order_items_quantity" CHECK (quantity >= 0 AND ng_quantity >= 0 AND quantity + ng_quantity > 0);--> statement-breakpoint
ALTER TABLE "quality_inspection_results" ADD CONSTRAINT "chk_quality_inspection_results_ok_ng_qty_total" CHECK (ok_qty IS NULL OR ok_qty + ng_qty = quantity);--> statement-breakpoint
ALTER TABLE "quality_inspection_results" ADD CONSTRAINT "chk_quality_inspection_results_ok_ng_qty_pair" CHECK ((ok_qty IS NULL AND ng_qty IS NULL) OR (ok_qty IS NOT NULL AND ng_qty IS NOT NULL AND ok_qty >= 0 AND ng_qty >= 0));--> statement-breakpoint
ALTER TABLE "quality_inspection_results" ADD CONSTRAINT "chk_quality_inspection_results_ok_ng_qty_requires_split" CHECK ((ok_qty IS NULL AND ng_qty IS NULL) OR disposition IN ('SORT', 'ACCEPT'));--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD CONSTRAINT "chk_quality_inspections_ok_ng_qty_pair" CHECK ((ok_qty IS NULL AND ng_qty IS NULL) OR (ok_qty IS NOT NULL AND ng_qty IS NOT NULL AND ok_qty >= 0 AND ng_qty >= 0));--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD CONSTRAINT "chk_quality_inspections_ok_ng_qty_requires_split" CHECK ((ok_qty IS NULL AND ng_qty IS NULL) OR disposition IN ('SORT', 'ACCEPT'));--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD CONSTRAINT "chk_quality_inspections_ok_ng_qty_total" CHECK (ok_qty IS NULL OR ok_qty + ng_qty = quantity);