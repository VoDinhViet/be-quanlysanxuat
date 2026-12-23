CREATE TYPE "production_job_operation_quantity_source" AS ENUM('WORKER_REPORT', 'OUTSOURCING_RECEIPT', 'SPECIAL_ACCEPTANCE', 'REMAKE_RETURN', 'OPENING_BALANCE');--> statement-breakpoint
CREATE TABLE "production_job_operation_quantity_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"production_job_operation_id" uuid NOT NULL,
	"completed_quantity_delta" numeric(18,4) NOT NULL,
	"rejected_quantity_delta" numeric(18,4) NOT NULL,
	"source" "production_job_operation_quantity_source" NOT NULL,
	"report_id" uuid,
	"ncr_id" uuid,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_production_job_operation_quantity_logs_operation_id" ON "production_job_operation_quantity_logs" ("production_job_operation_id");--> statement-breakpoint
CREATE INDEX "idx_production_job_operation_quantity_logs_report_id" ON "production_job_operation_quantity_logs" ("report_id");--> statement-breakpoint
CREATE INDEX "idx_production_job_operation_quantity_logs_ncr_id" ON "production_job_operation_quantity_logs" ("ncr_id");--> statement-breakpoint
CREATE INDEX "idx_production_job_operation_quantity_logs_created_by" ON "production_job_operation_quantity_logs" ("created_by");--> statement-breakpoint
ALTER TABLE "production_job_operation_quantity_logs" ADD CONSTRAINT "production_job_operation_quantity_logs_oFptubVbNyEE_fkey" FOREIGN KEY ("production_job_operation_id") REFERENCES "production_job_operations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "production_job_operation_quantity_logs" ADD CONSTRAINT "production_job_operation_quantity_logs_5IEJUBj2rJP4_fkey" FOREIGN KEY ("report_id") REFERENCES "production_job_operation_reports"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "production_job_operation_quantity_logs" ADD CONSTRAINT "production_job_operation_quantity_logs_ncr_id_ncrs_id_fkey" FOREIGN KEY ("ncr_id") REFERENCES "ncrs"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "production_job_operation_quantity_logs" ADD CONSTRAINT "production_job_operation_quantity_logs_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
INSERT INTO "production_job_operation_quantity_logs" ("production_job_operation_id", "completed_quantity_delta", "rejected_quantity_delta", "source", "report_id", "created_by", "created_at")
SELECT "production_job_operation_id", "completed_quantity_delta", "rejected_quantity_delta", 'WORKER_REPORT', "id", "created_by", "created_at"
FROM "production_job_operation_reports";--> statement-breakpoint
INSERT INTO "production_job_operation_quantity_logs" ("production_job_operation_id", "completed_quantity_delta", "rejected_quantity_delta", "source")
SELECT o."id", o."completed_quantity" - coalesce(r."completed", 0), o."rejected_quantity" - coalesce(r."rejected", 0), 'OPENING_BALANCE'
FROM "production_job_operations" o
LEFT JOIN (
	SELECT "production_job_operation_id", sum("completed_quantity_delta") AS "completed", sum("rejected_quantity_delta") AS "rejected"
	FROM "production_job_operation_reports"
	GROUP BY "production_job_operation_id"
) r ON r."production_job_operation_id" = o."id"
WHERE o."completed_quantity" <> coalesce(r."completed", 0) OR o."rejected_quantity" <> coalesce(r."rejected", 0);
