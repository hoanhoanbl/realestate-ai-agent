-- Chạy trước khi nâng cấp backend và L2. Không gửi bù cho các buổi vắng cũ.
ALTER TABLE viewings ADD COLUMN IF NOT EXISTS no_show_at timestamptz;
