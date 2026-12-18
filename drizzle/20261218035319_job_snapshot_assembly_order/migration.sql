-- Custom SQL migration file, put your code below! --

-- `production_job_bom_items.sort_order` từng chép `bom_lines.sort_order` (luôn 0), nên các màn đọc
-- theo nó thực chất xếp theo id. Bản chụp mới ghi thứ tự lắp (`buildPlanNodes`); câu này tính lại
-- cho Job đã có theo cùng luật: con trước cha, `FG` cuối, anh em theo công đoạn lắp vào rồi theo mã.
-- Chỉ đổi dữ liệu cột `sort_order`, chạy lại ra cùng kết quả.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
WITH RECURSIVE node_paths AS (
  SELECT
    node.id,
    node.production_job_id,
    ARRAY[
      CASE WHEN node.item_type = 'FG' THEN '1' ELSE '0' END,
      lpad(coalesce(operation.sort_order, 2147483647)::text, 10, '0'),
      node.code,
      node.id::text
    ] AS path
  FROM production_job_bom_items node
  LEFT JOIN production_job_operations operation ON operation.id = node.production_job_operation_id
  WHERE node.parent_id IS NULL
  UNION ALL
  SELECT
    node.id,
    node.production_job_id,
    parent.path || ARRAY[
      '0',
      lpad(coalesce(operation.sort_order, 2147483647)::text, 10, '0'),
      node.code,
      node.id::text
    ]
  FROM production_job_bom_items node
  JOIN node_paths parent ON parent.id = node.parent_id
  LEFT JOIN production_job_operations operation ON operation.id = node.production_job_operation_id
),
-- Thêm 'z' (lớn hơn cờ '0'/'1' của con) vào cuối đường dẫn để node cha đứng sau các con của nó.
assembly_orders AS (
  SELECT
    id,
    row_number() OVER (PARTITION BY production_job_id ORDER BY path || ARRAY['z']) - 1 AS sort_order
  FROM node_paths
)
UPDATE production_job_bom_items node
SET sort_order = assembly_orders.sort_order
FROM assembly_orders
WHERE node.id = assembly_orders.id AND node.sort_order <> assembly_orders.sort_order;
