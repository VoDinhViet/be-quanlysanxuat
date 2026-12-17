CREATE TYPE "supplied_by_party" AS ENUM('COMPANY', 'PARTNER');--> statement-breakpoint
ALTER TABLE "inventory_requisitions" ADD COLUMN "production_job_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD COLUMN "supplied_by" "supplied_by_party";--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "is_bom_confirmed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "production_job_bom_items" ADD COLUMN "supplied_by" "supplied_by_party";--> statement-breakpoint
CREATE INDEX "idx_inventory_requisitions_production_job_operation_id" ON "inventory_requisitions" ("production_job_operation_id");--> statement-breakpoint
ALTER TABLE "inventory_requisitions" ADD CONSTRAINT "fk_inventory_requisitions_production_job_operation_id" FOREIGN KEY ("production_job_operation_id") REFERENCES "production_job_operations"("id") ON DELETE SET NULL;--> statement-breakpoint
-- Dòng vật tư có sẵn coi là vật tư mua.
UPDATE "bom_lines" SET "supplied_by" = 'COMPANY' FROM "items" WHERE "items"."id" = "bom_lines"."item_id" AND "items"."type" = 'SUPPLY';--> statement-breakpoint
UPDATE "production_job_bom_items" SET "supplied_by" = 'COMPANY' WHERE "item_type" = 'SUPPLY';
