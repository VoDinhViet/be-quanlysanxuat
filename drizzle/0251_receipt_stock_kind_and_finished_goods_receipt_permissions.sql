-- Phiếu nhập kho có thêm phân loại `stock_kind` (vật tư / thành phẩm) để tách menu "Nhập kho thành
-- phẩm" và cấp quyền riêng. Phiếu có sẵn: `PRODUCTION` hoặc có dòng mặt hàng `FG` -> thành phẩm, còn
-- lại -> vật tư. Quyền `finished-goods-receipts:*` cấp cho mọi role đang có quyền `inventory:*`
-- tương ứng để không ai mất menu sau khi deploy. Idempotent ở phần quyền: chỉ thêm mã còn thiếu.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TYPE "public"."receipt_stock_kind" AS ENUM('MATERIAL', 'FINISHED_GOODS');
--> statement-breakpoint
ALTER TABLE "inventory_receipts" ADD COLUMN "stock_kind" "receipt_stock_kind" DEFAULT 'MATERIAL' NOT NULL;
--> statement-breakpoint
UPDATE "inventory_receipts" r
SET "stock_kind" = 'FINISHED_GOODS'
WHERE r."receipt_type" = 'PRODUCTION'
  OR EXISTS (
    SELECT 1
    FROM "inventory_receipt_items" ri
    JOIN "items" i ON i."id" = ri."item_id"
    WHERE ri."receipt_id" = r."id" AND i."type" = 'FG'
  );
--> statement-breakpoint
CREATE INDEX "idx_inventory_receipts_stock_kind" ON "inventory_receipts" USING btree ("stock_kind");
--> statement-breakpoint
UPDATE roles
SET permissions = permissions || '["finished-goods-receipts:read"]'::jsonb, updated_at = now()
WHERE permissions ? 'inventory:read' AND NOT permissions ? 'finished-goods-receipts:read';
--> statement-breakpoint
UPDATE roles
SET permissions = permissions || '["finished-goods-receipts:create"]'::jsonb, updated_at = now()
WHERE permissions ? 'inventory:create' AND NOT permissions ? 'finished-goods-receipts:create';
--> statement-breakpoint
UPDATE roles
SET permissions = permissions || '["finished-goods-receipts:update"]'::jsonb, updated_at = now()
WHERE permissions ? 'inventory:update' AND NOT permissions ? 'finished-goods-receipts:update';
--> statement-breakpoint
UPDATE roles
SET permissions = permissions || '["finished-goods-receipts:delete"]'::jsonb, updated_at = now()
WHERE permissions ? 'inventory:delete' AND NOT permissions ? 'finished-goods-receipts:delete';
