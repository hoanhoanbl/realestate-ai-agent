-- Rà soát trước v0.5.0. Chỉ thêm cột/index, chạy lặp được. Chạy SAU fe-43-journey.sql và harden-core-n8n.sql,
-- TRƯỚC khi backend mới khởi động, và chạy lại lần nữa sau khi deploy.
-- psql -v ON_ERROR_STOP=1 -f backend/sql/ra-soat-v050.sql
BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;

ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS hold_until timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by varchar(100),
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS settlement varchar(20),
  ADD COLUMN IF NOT EXISTS refund_amount bigint;

UPDATE contracts SET hold_until = created_at + interval '30 days' WHERE hold_until IS NULL;

-- Một khách chỉ có một hợp đồng đang hiệu lực. Dữ liệu cũ đang trùng thì dừng ở đây (tự hoàn tác) để xử lý tay,
-- vì backend mới cũng không khởi động được khi còn trùng.
DO $$
DECLARE trung text;
BEGIN
  SELECT string_agg(lead_id::text, ', ') INTO trung FROM (
    SELECT lead_id FROM contracts
    WHERE status IN ('DRAFTING', 'PENDING_APPROVAL', 'SENT', 'SIGNED')
    GROUP BY lead_id HAVING count(*) > 1
  ) t;
  IF trung IS NOT NULL THEN
    RAISE EXCEPTION 'Khách có nhiều hơn một hợp đồng đang hiệu lực, cần xử lý trước: %', trung;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_contracts_active_lead ON contracts (lead_id)
  WHERE status IN ('DRAFTING', 'PENDING_APPROVAL', 'SENT', 'SIGNED');

-- Hạn duyệt 48 giờ của hợp đồng đang chờ duyệt (hợp đồng cũ tính từ lần cập nhật cuối, tức lúc lưu bản nháp)
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS approval_due_at timestamptz;
UPDATE contracts SET approval_due_at = updated_at + interval '48 hours'
  WHERE status = 'PENDING_APPROVAL' AND approval_due_at IS NULL;

COMMIT;
