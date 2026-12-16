ALTER TYPE "upload_type" ADD VALUE 'NCR_EVIDENCE';--> statement-breakpoint
CREATE TABLE "ncr_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ncr_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ncr_files_ncr_file" ON "ncr_files" ("ncr_id","file_id");--> statement-breakpoint
CREATE INDEX "idx_ncr_files_file_id" ON "ncr_files" ("file_id");--> statement-breakpoint
ALTER TABLE "ncr_files" ADD CONSTRAINT "ncr_files_ncr_id_ncrs_id_fkey" FOREIGN KEY ("ncr_id") REFERENCES "ncrs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ncr_files" ADD CONSTRAINT "ncr_files_file_id_files_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT;