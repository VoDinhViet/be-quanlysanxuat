ALTER TYPE "production_order_log_action" ADD VALUE 'NG_ALLOWANCE_UPDATED';--> statement-breakpoint
ALTER TYPE "production_job_log_action" ADD VALUE 'OPERATION_CLOSED';--> statement-breakpoint
ALTER TYPE "production_job_log_action" ADD VALUE 'OPERATION_REOPENED';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "completed_at" timestamp;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "completed_by" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "completion_reason" varchar(500);--> statement-breakpoint
ALTER TABLE "production_job_operations" ADD COLUMN "manual_closed_at" timestamp;--> statement-breakpoint
ALTER TABLE "production_job_operations" ADD COLUMN "manual_closed_by" uuid;--> statement-breakpoint
ALTER TABLE "production_job_operations" ADD COLUMN "manual_close_reason" varchar(500);--> statement-breakpoint
ALTER TABLE "production_orders" ADD COLUMN "allowed_ng_percent" numeric(7,4);--> statement-breakpoint
ALTER TABLE "production_orders" ADD COLUMN "allowed_ng_quantity" numeric(18,4);--> statement-breakpoint
CREATE INDEX "idx_orders_completed_by" ON "orders" ("completed_by");--> statement-breakpoint
CREATE INDEX "idx_production_job_operations_manual_closed_by" ON "production_job_operations" ("manual_closed_by");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_completed_by_users_id_fkey" FOREIGN KEY ("completed_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "production_job_operations" ADD CONSTRAINT "production_job_operations_manual_closed_by_users_id_fkey" FOREIGN KEY ("manual_closed_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "chk_production_orders_allowed_ng" CHECK ((allowed_ng_percent IS NULL OR allowed_ng_quantity IS NULL)
          AND (allowed_ng_percent IS NULL OR (allowed_ng_percent >= 0 AND allowed_ng_percent <= 100))
          AND (allowed_ng_quantity IS NULL OR allowed_ng_quantity >= 0));