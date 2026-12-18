-- Bỏ thứ tự tay của dòng BOM: màn BOM xếp dòng theo `created_at`, không có thao tác đổi thứ tự.
-- Thứ tự cũ chép từ `bom_items` khi chuyển đổi Part sẽ mất (đã chốt 2026-12-18).
ALTER TABLE "bom_lines" DROP COLUMN "sort_order";
