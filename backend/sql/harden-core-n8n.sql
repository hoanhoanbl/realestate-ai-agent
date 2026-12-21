-- =============================================================================
-- harden-core-n8n-workflows: Script nâng cấp schema cộng thêm & an toàn (idempotent)
-- Khớp chính xác tên cột, kiểu dữ liệu và index của TypeORM entities trong backend.
-- Chạy được nhiều lần mà không mất dữ liệu lịch sử hay làm thay đổi hồ sơ cũ.
--
-- Mục đích:
--   1. Thêm nhóm cột quyền nhận thư chăm sóc L9 trên bảng `leads` (mặc định FALSE,
--      tách biệt hoàn toàn với `consent_marketing` cũ để không tự bật quyền gửi L9).
--   2. Tạo bảng `viewing_reschedule_tasks` (tác vụ xử lý yêu cầu đổi giờ theo buổi xem).
--   3. Tạo bảng `delivery_actions` (dấu kết quả gửi, biên nhận và đối soát L1b/L3/L5/L9).
--   4. Tạo bảng `feedback_outbox_events` (hộp thư phát lại bền vững L5 theo giao dịch).
--   5. Dừng an toàn các tác vụ marketing lịch sử còn dang dở (`WARM_NUDGE`,
--      `HOT_NUDGE`, `COLD_NURTURE`) trong `followup_tasks` mà KHÔNG xoá lịch sử.
-- =============================================================================

BEGIN;

-- 1. Cột quyền nhận thư chăm sóc L9 trên `leads`
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS care_email_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS care_email_consent_email varchar(255) NULL,
  ADD COLUMN IF NOT EXISTS care_email_consent_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS care_email_consent_source varchar(40) NULL,
  ADD COLUMN IF NOT EXISTS care_email_consent_version varchar(40) NULL,
  ADD COLUMN IF NOT EXISTS care_email_revoked_at timestamptz NULL;

-- 2. Bảng tác vụ đổi giờ theo buổi xem (`viewing_reschedule_tasks`)
CREATE TABLE IF NOT EXISTS viewing_reschedule_tasks (
  id serial PRIMARY KEY,
  viewing_id integer NOT NULL,
  lead_id integer NOT NULL,
  requested_viewing_time timestamptz NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'OPEN',
  assigned_user_id integer NULL,
  due_at timestamptz NOT NULL,
  note text NULL,
  request_count integer NOT NULL DEFAULT 1,
  last_requested_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz NULL,
  resolved_by varchar(120) NULL,
  resolution_note text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_viewing_reschedule_open
  ON viewing_reschedule_tasks (viewing_id)
  WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_viewing_reschedule_tasks_viewing_id
  ON viewing_reschedule_tasks (viewing_id);

CREATE INDEX IF NOT EXISTS idx_viewing_reschedule_tasks_lead_id
  ON viewing_reschedule_tasks (lead_id);

-- 3. Bảng dấu kết quả gửi & đối soát (`delivery_actions`)
CREATE TABLE IF NOT EXISTS delivery_actions (
  id serial PRIMARY KEY,
  action_key varchar(200) NOT NULL,
  workflow varchar(20) NOT NULL,
  action_type varchar(60) NOT NULL,
  entity_type varchar(40) NOT NULL,
  entity_id integer NOT NULL,
  lead_id integer NULL,
  execution_id varchar(120) NULL,
  channel varchar(30) NOT NULL,
  recipient_masked varchar(160) NULL,
  status varchar(30) NOT NULL DEFAULT 'STARTED',
  receipt varchar(255) NULL,
  reason text NULL,
  resolution_note text NULL,
  resolved_by varchar(120) NULL,
  resolved_at timestamptz NULL,
  attempt_count integer NOT NULL DEFAULT 1,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_actions_action_key
  ON delivery_actions (action_key);

CREATE INDEX IF NOT EXISTS idx_delivery_actions_entity_id
  ON delivery_actions (entity_id);

CREATE INDEX IF NOT EXISTS idx_delivery_actions_lead_id
  ON delivery_actions (lead_id);

CREATE INDEX IF NOT EXISTS idx_delivery_actions_status
  ON delivery_actions (status);

-- 4. Bảng hộp thư phát lại sự kiện phản hồi L5 (`feedback_outbox_events`)
CREATE TABLE IF NOT EXISTS feedback_outbox_events (
  id serial PRIMARY KEY,
  event_id varchar(100) NOT NULL,
  feedback_id integer NOT NULL,
  lead_id integer NOT NULL,
  payload jsonb NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz NULL,
  last_execution_id varchar(120) NULL,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_outbox_event_id
  ON feedback_outbox_events (event_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_outbox_feedback_id
  ON feedback_outbox_events (feedback_id);

CREATE INDEX IF NOT EXISTS idx_feedback_outbox_lead_id
  ON feedback_outbox_events (lead_id);

CREATE INDEX IF NOT EXISTS idx_feedback_outbox_status_next
  ON feedback_outbox_events (status, next_attempt_at);

-- 5. Dừng an toàn các tác vụ marketing lịch sử còn dang dở (KHÔNG xoá lịch sử)
--    Chỉ dừng nhóm chờ/lỗi/đang giữ chưa xong; giữ nguyên COMPLETED và REVIEW để đối soát.
UPDATE followup_tasks
SET
  state = 'CANCELLED',
  last_error = COALESCE(NULLIF(last_error, ''), 'Đã dừng do gỡ tích hợp marketing (harden-core-n8n-workflows)'),
  updated_at = now()
WHERE type IN ('WARM_NUDGE', 'HOT_NUDGE', 'COLD_NURTURE')
  AND state IN ('CLAIMED', 'FAILED', 'ACTION_STARTED', 'ACTION_DONE');

COMMIT;

-- Báo cáo đối chiếu sau nâng cấp
SELECT
  (SELECT count(*) FROM leads) AS total_leads,
  (SELECT count(*) FROM leads WHERE consent_marketing = true) AS legacy_marketing_consent_leads,
  (SELECT count(*) FROM leads WHERE care_email_consent = true) AS l9_care_email_consent_leads,
  (SELECT count(*) FROM followup_tasks WHERE type IN ('WARM_NUDGE', 'HOT_NUDGE', 'COLD_NURTURE') AND state = 'REVIEW') AS legacy_marketing_review_tasks,
  (SELECT count(*) FROM followup_tasks WHERE type IN ('WARM_NUDGE', 'HOT_NUDGE', 'COLD_NURTURE') AND state = 'COMPLETED') AS legacy_marketing_completed_tasks;
