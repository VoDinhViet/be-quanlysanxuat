ALTER TYPE "production_job_bom_item_type" ADD VALUE 'PRODUCT';--> statement-breakpoint
ALTER TABLE "production_job_bom_items" DROP CONSTRAINT "chk_production_job_bom_items_item_type";