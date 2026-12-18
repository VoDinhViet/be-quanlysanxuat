ALTER TABLE "production_jobs" ADD COLUMN "ng_percent" numeric(7,4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "production_order_items" ADD COLUMN "ng_percent" numeric(7,4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "production_order_items" ADD COLUMN "ng_quantity" numeric(18,4);--> statement-breakpoint
ALTER TABLE "production_jobs" ADD CONSTRAINT "chk_production_jobs_ng_percent" CHECK (ng_percent BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "production_order_items" ADD CONSTRAINT "chk_production_order_items_ng_percent" CHECK (ng_percent BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "production_order_items" ADD CONSTRAINT "chk_production_order_items_ng_quantity" CHECK (ng_quantity IS NULL OR (ng_quantity >= 0 AND ng_percent = 0));