-- BOM phẳng (VĐ05): bom_lines và product_operations thay bom_items, bom_operations,
-- routing_operations và boms. Chỉ thêm, bảng cũ giữ nguyên nên bản trước vẫn chạy được;
-- pnpm db:convert-bom đổ dữ liệu ngay sau migration này, một migration sau mới bỏ bảng cũ.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE "bom_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" numeric(18,6) NOT NULL,
	"product_operation_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"note" varchar(1000),
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	"deleted_by" uuid,
	CONSTRAINT "chk_bom_lines_quantity_positive" CHECK (quantity > 0),
	CONSTRAINT "chk_bom_lines_not_self" CHECK (product_id <> item_id)
);
--> statement-breakpoint
CREATE TABLE "product_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"type" "operation_type" DEFAULT 'INHOUSE'::"operation_type" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"note" varchar(1000),
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	"deleted_by" uuid,
	CONSTRAINT "uq_product_operations_id_product" UNIQUE("id","product_id")
);
--> statement-breakpoint
ALTER TABLE "production_job_bom_items" ADD COLUMN "production_job_operation_id" uuid;--> statement-breakpoint
CREATE INDEX "idx_bom_lines_product_id" ON "bom_lines" ("product_id");--> statement-breakpoint
CREATE INDEX "idx_bom_lines_item_id" ON "bom_lines" ("item_id");--> statement-breakpoint
CREATE INDEX "idx_bom_lines_product_operation_id" ON "bom_lines" ("product_operation_id");--> statement-breakpoint
CREATE INDEX "idx_bom_lines_created_by" ON "bom_lines" ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_bom_lines_product_item_no_operation" ON "bom_lines" ("product_id","item_id") WHERE product_operation_id IS NULL AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_bom_lines_product_item_operation" ON "bom_lines" ("product_id","item_id","product_operation_id") WHERE product_operation_id IS NOT NULL AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_product_operations_product_id" ON "product_operations" ("product_id");--> statement-breakpoint
CREATE INDEX "idx_product_operations_operation_id" ON "product_operations" ("operation_id");--> statement-breakpoint
CREATE INDEX "idx_product_operations_created_by" ON "product_operations" ("created_by");--> statement-breakpoint
CREATE INDEX "idx_production_job_bom_items_production_job_operation_id" ON "production_job_bom_items" ("production_job_operation_id");--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_product_id_items_id_fkey" FOREIGN KEY ("product_id") REFERENCES "items"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_item_id_items_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_deleted_by_users_id_fkey" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "fk_bom_lines_product_operation_id_product" FOREIGN KEY ("product_operation_id","product_id") REFERENCES "product_operations"("id","product_id");--> statement-breakpoint
ALTER TABLE "product_operations" ADD CONSTRAINT "product_operations_product_id_items_id_fkey" FOREIGN KEY ("product_id") REFERENCES "items"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_operations" ADD CONSTRAINT "product_operations_operation_id_operations_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "product_operations" ADD CONSTRAINT "product_operations_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "product_operations" ADD CONSTRAINT "product_operations_deleted_by_users_id_fkey" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "production_job_bom_items" ADD CONSTRAINT "fk_production_job_bom_items_production_job_operation_id" FOREIGN KEY ("production_job_operation_id") REFERENCES "production_job_operations"("id") ON DELETE SET NULL;