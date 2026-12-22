CREATE TABLE "inventory_receipt_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"inventory_receipt_item_id" uuid NOT NULL,
	"quantity_delta" numeric(18,4) NOT NULL,
	"quotation_quantity_delta" numeric(18,4),
	"reason" varchar(500) NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_inventory_receipt_corrections_receipt_item_id" ON "inventory_receipt_corrections" ("inventory_receipt_item_id");--> statement-breakpoint
CREATE INDEX "idx_inventory_receipt_corrections_created_by" ON "inventory_receipt_corrections" ("created_by");--> statement-breakpoint
ALTER TABLE "inventory_receipt_corrections" ADD CONSTRAINT "inventory_receipt_corrections_QC0C7IilyzTC_fkey" FOREIGN KEY ("inventory_receipt_item_id") REFERENCES "inventory_receipt_items"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "inventory_receipt_corrections" ADD CONSTRAINT "inventory_receipt_corrections_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "inventory_receipt_items" DROP CONSTRAINT "chk_inventory_receipt_items_quantity_positive", ADD CONSTRAINT "chk_inventory_receipt_items_quantity_positive" CHECK (quantity >= 0);--> statement-breakpoint
ALTER TABLE "inventory_receipt_items" DROP CONSTRAINT "chk_inventory_receipt_items_quotation_quantity", ADD CONSTRAINT "chk_inventory_receipt_items_quotation_quantity" CHECK (quotation_quantity IS NULL OR quotation_quantity >= 0);