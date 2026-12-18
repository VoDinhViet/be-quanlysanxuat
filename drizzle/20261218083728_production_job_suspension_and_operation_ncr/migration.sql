ALTER TYPE "production_job_status" ADD VALUE 'SUSPENDED' BEFORE 'WAITING_QC';--> statement-breakpoint
ALTER TYPE "production_job_log_action" ADD VALUE 'SUSPENDED';--> statement-breakpoint
ALTER TYPE "production_job_log_action" ADD VALUE 'RESUMED';--> statement-breakpoint
ALTER TYPE "ncr_origin_type" ADD VALUE 'OPERATION';--> statement-breakpoint
ALTER TABLE "ncrs" ADD COLUMN "production_job_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "ncrs" ADD COLUMN "special_accept_qty" numeric(18,4) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_ncrs_production_job_operation_id" ON "ncrs" ("production_job_operation_id");--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_py2RMHHlSv0P_fkey" FOREIGN KEY ("production_job_operation_id") REFERENCES "production_job_operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "production_jobs" DROP CONSTRAINT "chk_production_jobs_status_fields", ADD CONSTRAINT "chk_production_jobs_status_fields" CHECK ((status = 'PENDING' AND started_at IS NULL AND completed_at IS NULL)
          OR (status = 'COMPLETED' AND started_at IS NOT NULL AND completed_at IS NOT NULL)
          OR (status NOT IN ('PENDING', 'COMPLETED') AND started_at IS NOT NULL AND completed_at IS NULL));--> statement-breakpoint
ALTER TABLE "ncrs" DROP CONSTRAINT "chk_ncrs_quantities", ADD CONSTRAINT "chk_ncrs_quantities" CHECK (ng_qty >= 0 AND rework_qty >= 0 AND remake_qty >= 0 AND special_accept_qty >= 0 AND rework_qty + remake_qty + special_accept_qty <= ng_qty);