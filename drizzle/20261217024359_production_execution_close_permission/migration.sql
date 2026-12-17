-- Custom SQL migration file, put your code below! --

-- Mã mới `production-execution:close` (đóng / mở lại công đoạn bằng tay). Cấp cho role đang duyệt
-- LSX (`production:approve`, thường là quản lý sản xuất) để không ai phải cấp lại sau khi deploy;
-- Trưởng xưởng được cấp thêm ở màn Phân quyền.
-- Idempotent: chỉ thêm mã còn thiếu, chạy lại không đổi gì.
UPDATE roles
SET permissions = permissions || '["production-execution:close"]'::jsonb, updated_at = now()
WHERE permissions ? 'production:approve' AND NOT permissions ? 'production-execution:close';
