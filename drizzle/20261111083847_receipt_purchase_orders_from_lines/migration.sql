-- Một phiếu nhập có thể gồm dòng của nhiều PO cùng nhà cung cấp: PO của phiếu là PO của các dòng
-- (`inventory_receipt_items.purchase_order_item_id`), nên bỏ cột PO ở đầu phiếu. IQC và phiếu trả NCC
-- khoá đúng dòng phiếu thay vì cặp (phiếu, vật tư), vì gộp PO dễ có cùng vật tư trên hai dòng.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
DO $$
DECLARE
  orphan_lines integer;
  ambiguous_pairs integer;
BEGIN
  SELECT count(*) INTO orphan_lines
  FROM inventory_receipt_items i
  JOIN inventory_receipts r ON r.id = i.receipt_id
  WHERE r.purchase_order_id IS NOT NULL AND i.purchase_order_item_id IS NULL;
  IF orphan_lines > 0 THEN
    RAISE EXCEPTION 'Migration 0253 aborted: % receipt lines of receipts with a purchase order have no purchase_order_item_id', orphan_lines;
  END IF;

  SELECT count(*) INTO ambiguous_pairs FROM (
    SELECT receipt_id, item_id FROM inventory_receipt_items GROUP BY receipt_id, item_id HAVING count(*) > 1
  ) duplicated
  WHERE EXISTS (
    SELECT 1 FROM quality_inspections q
    WHERE q.origin_type = 'INVENTORY_RECEIPT' AND q.origin_id = duplicated.receipt_id AND q.item_id = duplicated.item_id
  ) OR EXISTS (
    SELECT 1 FROM supplier_returns s
    WHERE s.inventory_receipt_id = duplicated.receipt_id AND s.item_id = duplicated.item_id
  );
  IF ambiguous_pairs > 0 THEN
    RAISE EXCEPTION 'Migration 0253 aborted: % (receipt, item) pairs appear on several lines and have IQC or supplier returns; link them by hand first', ambiguous_pairs;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD COLUMN "inventory_receipt_item_id" uuid;
--> statement-breakpoint
ALTER TABLE "supplier_returns" ADD COLUMN "inventory_receipt_item_id" uuid;
--> statement-breakpoint
UPDATE "quality_inspections" q
SET inventory_receipt_item_id = i.id
FROM "inventory_receipt_items" i
WHERE q.origin_type = 'INVENTORY_RECEIPT' AND i.receipt_id = q.origin_id AND i.item_id = q.item_id;
--> statement-breakpoint
UPDATE "supplier_returns" s
SET inventory_receipt_item_id = i.id
FROM "inventory_receipt_items" i
WHERE s.inventory_receipt_id IS NOT NULL AND i.receipt_id = s.inventory_receipt_id AND i.item_id = s.item_id;
--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_inventory_receipt_item_id_inventory_receipt_items_id_fk" FOREIGN KEY ("inventory_receipt_item_id") REFERENCES "public"."inventory_receipt_items"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_inventory_receipt_item_id_inventory_receipt_items_id_fk" FOREIGN KEY ("inventory_receipt_item_id") REFERENCES "public"."inventory_receipt_items"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_quality_inspections_inventory_receipt_item_id" ON "quality_inspections" USING btree ("inventory_receipt_item_id");
--> statement-breakpoint
CREATE INDEX "idx_supplier_returns_inventory_receipt_item_id" ON "supplier_returns" USING btree ("inventory_receipt_item_id");
--> statement-breakpoint
ALTER TABLE "inventory_receipts" DROP CONSTRAINT "inventory_receipts_purchase_order_id_purchase_orders_id_fk";
--> statement-breakpoint
DROP INDEX "idx_inventory_receipts_purchase_order_id";
--> statement-breakpoint
ALTER TABLE "inventory_receipts" DROP COLUMN "purchase_order_id";
