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

-- Số điện thoại viết 84905…, 0084905…, +84 0905… là cùng một số với 0905… (cùng quy tắc với
-- backend/src/leads/intake-rules.ts). Chỉ ghi lại khi kết quả không trùng khách khác; không gộp, không xoá khách.
CREATE OR REPLACE FUNCTION pg_temp.ra_soat_sdt(raw text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(regexp_replace(raw, '[[:space:].()\-]', '', 'g'), '^(?:\+84|0084|84(?=0?[1-9][0-9]{8,9}$))0?', '0')
$$;

UPDATE leads l
SET phone_normalized = pg_temp.ra_soat_sdt(COALESCE(l.phone_normalized, l.phone))
WHERE pg_temp.ra_soat_sdt(COALESCE(l.phone_normalized, l.phone)) IS DISTINCT FROM l.phone_normalized
  AND pg_temp.ra_soat_sdt(COALESCE(l.phone_normalized, l.phone)) ~ '^[0-9]{8,15}$'
  AND NOT EXISTS (
    SELECT 1 FROM leads o
    WHERE o.id <> l.id
      AND pg_temp.ra_soat_sdt(COALESCE(o.phone_normalized, o.phone)) = pg_temp.ra_soat_sdt(COALESCE(l.phone_normalized, l.phone))
  );

-- Các khách cùng một số nhưng chưa ghi lại được, cần xem và xử lý tay (không có dòng nào là tốt):
SELECT pg_temp.ra_soat_sdt(COALESCE(phone_normalized, phone)) AS so_trung, array_agg(id ORDER BY id) AS ma_khach
FROM leads
GROUP BY 1
HAVING count(*) > 1 AND bool_or(phone_normalized IS DISTINCT FROM pg_temp.ra_soat_sdt(COALESCE(phone_normalized, phone)));

-- Luồng 6 chỉ cho xem lịch của khách đã gắn với đúng cuộc chat, nên tài khoản chỉ đọc cần ba cột này
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'n8n_readonly') AND to_regclass('public.chat_logs') IS NOT NULL THEN
    GRANT SELECT (channel, chat_id, lead_id) ON chat_logs TO n8n_readonly;
  END IF;
END $$;

-- Lúc tạo buổi xem; buổi cũ để trống (thêm cột trước, đặt mặc định sau thì dòng cũ không bị điền giờ chạy script).
ALTER TABLE viewings ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE viewings ALTER COLUMN created_at SET DEFAULT now();

-- Hạn duyệt 48 giờ của hợp đồng đang chờ duyệt (hợp đồng cũ tính từ lần cập nhật cuối, tức lúc lưu bản nháp)
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS approval_due_at timestamptz;
UPDATE contracts SET approval_due_at = updated_at + interval '48 hours'
  WHERE status = 'PENDING_APPROVAL' AND approval_due_at IS NULL;

COMMIT;
