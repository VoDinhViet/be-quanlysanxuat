-- Only VND and USD remain. Stop before changing anything if an order still uses another currency.
DO $$
DECLARE codes text;
BEGIN
	SELECT string_agg("code", ', ') INTO codes FROM "orders" WHERE "currency"::text NOT IN ('VND', 'USD');
	IF codes IS NOT NULL THEN
		RAISE EXCEPTION 'Only VND and USD are supported. Change the currency of these orders first: %', codes;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "currency" DROP DEFAULT;--> statement-breakpoint
DROP TYPE "currency";--> statement-breakpoint
CREATE TYPE "currency" AS ENUM('VND', 'USD');--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "currency" SET DATA TYPE "currency" USING "currency"::"currency";--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "currency" SET DEFAULT 'VND'::"currency";--> statement-breakpoint
ALTER TABLE "bom_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,6) USING "quantity"::numeric(18,6);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "total" SET DATA TYPE numeric(18,4) USING "total"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "discount_percent" SET DATA TYPE numeric(7,4) USING "discount_percent"::numeric(7,4);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "subtotal" SET DATA TYPE numeric(18,4) USING "subtotal"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "discount_value" SET DATA TYPE numeric(18,4) USING "discount_value"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "discount_amount" SET DATA TYPE numeric(18,4) USING "discount_amount"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "vat_percent" SET DATA TYPE numeric(7,4) USING "vat_percent"::numeric(7,4);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "vat_amount" SET DATA TYPE numeric(18,4) USING "vat_amount"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "shipping_fee" SET DATA TYPE numeric(18,4) USING "shipping_fee"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_jobs" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_order_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_order_items" ALTER COLUMN "order_qty" SET DATA TYPE numeric(18,4) USING "order_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_order_items" ALTER COLUMN "on_hand_qty" SET DATA TYPE numeric(18,4) USING "on_hand_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_order_items" ALTER COLUMN "available_qty" SET DATA TYPE numeric(18,4) USING "available_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_order_items" ALTER COLUMN "from_stock_qty" SET DATA TYPE numeric(18,4) USING "from_stock_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_job_bom_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,6) USING "quantity"::numeric(18,6);--> statement-breakpoint
ALTER TABLE "production_job_operations" ALTER COLUMN "completed_quantity" SET DATA TYPE numeric(18,4) USING "completed_quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_request_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_receipt_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_issue_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_transactions" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_balances" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "min_stock" SET DATA TYPE numeric(18,4) USING "min_stock"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "specific_weight" SET DATA TYPE numeric(18,4) USING "specific_weight"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "supplier_returns" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_quotation_item_allocations" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outsourcing_order_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outsourcing_order_items" ALTER COLUMN "weight" SET DATA TYPE numeric(18,4) USING "weight"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outsourcing_order_items" ALTER COLUMN "area" SET DATA TYPE numeric(18,4) USING "area"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outsourcing_receipt_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outsourcing_receipt_items" ALTER COLUMN "weight" SET DATA TYPE numeric(18,4) USING "weight"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outsourcing_receipt_items" ALTER COLUMN "area" SET DATA TYPE numeric(18,4) USING "area"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "outbound_order_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_requisition_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_job_operations" ALTER COLUMN "rejected_quantity" SET DATA TYPE numeric(18,4) USING "rejected_quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_job_operation_reports" ALTER COLUMN "completed_quantity_delta" SET DATA TYPE numeric(18,4) USING "completed_quantity_delta"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_job_operation_reports" ALTER COLUMN "rejected_quantity_delta" SET DATA TYPE numeric(18,4) USING "rejected_quantity_delta"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "quality_inspections" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "quality_inspections" ALTER COLUMN "sort_ok_qty" SET DATA TYPE numeric(18,4) USING "sort_ok_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "quality_inspections" ALTER COLUMN "sort_ng_qty" SET DATA TYPE numeric(18,4) USING "sort_ng_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "quality_inspection_results" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "quality_inspection_results" ALTER COLUMN "sort_ok_qty" SET DATA TYPE numeric(18,4) USING "sort_ok_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "quality_inspection_results" ALTER COLUMN "sort_ng_qty" SET DATA TYPE numeric(18,4) USING "sort_ng_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_adjustment_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_request_items" ALTER COLUMN "from_stock_qty" SET DATA TYPE numeric(18,4) USING "from_stock_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "vat_percent" SET DATA TYPE numeric(7,4) USING "vat_percent"::numeric(7,4);--> statement-breakpoint
ALTER TABLE "ncrs" ALTER COLUMN "ng_qty" SET DATA TYPE numeric(18,4) USING "ng_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "ncrs" ALTER COLUMN "rework_qty" SET DATA TYPE numeric(18,4) USING "rework_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "ncrs" ALTER COLUMN "remake_qty" SET DATA TYPE numeric(18,4) USING "remake_qty"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "ncr_cost_lines" ALTER COLUMN "quantity" SET DATA TYPE numeric(18,4) USING "quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "inventory_receipt_items" ALTER COLUMN "quotation_quantity" SET DATA TYPE numeric(18,4) USING "quotation_quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_quotation_item_suppliers" ALTER COLUMN "quotation_quantity" SET DATA TYPE numeric(18,4) USING "quotation_quantity"::numeric(18,4);--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "quotation_quantity" SET DATA TYPE numeric(18,4) USING "quotation_quantity"::numeric(18,4);