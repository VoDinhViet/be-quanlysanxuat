ALTER TABLE "purchase_requests" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "archived_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "archive_reason" varchar(500);--> statement-breakpoint
CREATE INDEX "idx_purchase_requests_archived_by" ON "purchase_requests" ("archived_by");--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_archived_by_users_id_fkey" FOREIGN KEY ("archived_by") REFERENCES "users"("id") ON DELETE SET NULL;