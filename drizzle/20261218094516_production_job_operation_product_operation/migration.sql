ALTER TABLE "production_job_operations" ADD COLUMN "product_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "ncrs" ADD COLUMN "returned_qty" numeric(18,4) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_production_job_operations_product_operation_id" ON "production_job_operations" ("product_operation_id");--> statement-breakpoint
ALTER TABLE "production_job_operations" ADD CONSTRAINT "production_job_operations_1ZElJwRfB8jn_fkey" FOREIGN KEY ("product_operation_id") REFERENCES "product_operations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "ncrs" DROP CONSTRAINT "chk_ncrs_quantities", ADD CONSTRAINT "chk_ncrs_quantities" CHECK (ng_qty >= 0 AND rework_qty >= 0 AND remake_qty >= 0 AND special_accept_qty >= 0 AND rework_qty + remake_qty + special_accept_qty <= ng_qty AND returned_qty >= 0 AND returned_qty <= remake_qty);--> statement-breakpoint
-- Job cũ: chỉ điền khi node (sản phẩm) có đúng một bước BOM chưa xoá dùng công đoạn danh mục đó.
UPDATE "production_job_operations" AS "job_operation"
SET "product_operation_id" = "matched"."product_operation_id"
FROM (
  SELECT "jo"."id" AS "job_operation_id", min("po"."id"::text)::uuid AS "product_operation_id"
  FROM "production_job_operations" AS "jo"
  JOIN "production_job_bom_items" AS "bi" ON "bi"."id" = "jo"."production_job_bom_item_id"
  JOIN "product_operations" AS "po"
    ON "po"."product_id" = "bi"."item_id"
   AND "po"."operation_id" = "jo"."operation_id"
   AND "po"."deleted_at" IS NULL
  GROUP BY "jo"."id"
  HAVING count(*) = 1
) AS "matched"
WHERE "job_operation"."id" = "matched"."job_operation_id";
