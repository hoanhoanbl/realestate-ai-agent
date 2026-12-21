-- Xoá dữ liệu mẫu cũ (chỉ các lead dùng email +demo)
DELETE FROM viewing_reschedule_tasks WHERE lead_id IN (SELECT id FROM leads WHERE email LIKE 'nhadn2457+demo%');
DELETE FROM contracts   WHERE lead_id IN (SELECT id FROM leads WHERE email LIKE 'nhadn2457+demo%');
DELETE FROM feedbacks   WHERE lead_id IN (SELECT id FROM leads WHERE email LIKE 'nhadn2457+demo%');
DELETE FROM lead_events WHERE lead_id IN (SELECT id FROM leads WHERE email LIKE 'nhadn2457+demo%');
DELETE FROM viewings    WHERE lead_id IN (SELECT id FROM leads WHERE email LIKE 'nhadn2457+demo%');
DELETE FROM leads       WHERE email LIKE 'nhadn2457+demo%';

-- REMINDER: đã chốt lịch, căn đang bán, xem sau 5 giờ nữa (chưa có thư xác nhận trong 24h)
WITH l AS (
  INSERT INTO leads (name, email, phone, budget, needs, score, level, reason, status, automation_status)
  VALUES ('Nguyễn Văn Nhắc', 'nhadn2457+demo1@gmail.com', '0900000001', 3000000000, 'Căn hộ 2PN', 85, 'HOT', 'Dữ liệu mẫu', 'CONFIRMED', 'COMPLETED')
  RETURNING id)
INSERT INTO viewings (property_id, lead_id, viewing_time, status) SELECT 1, id, now() + interval '5 hours', 'NEW' FROM l;

-- FEEDBACK: nhân viên đã ghi nhận khách đến xem (VIEWED/ATTENDED), giờ xem qua 3 giờ
WITH l AS (
  INSERT INTO leads (name, email, phone, budget, needs, score, level, reason, status, automation_status, contacted_at)
  VALUES ('Trần Thị Cảm', 'nhadn2457+demo2@gmail.com', '0900000002', 2800000000, 'Căn hộ gần trường học', 78, 'HOT', 'Dữ liệu mẫu', 'VIEWED', 'COMPLETED', now() - interval '3 hours')
  RETURNING id)
INSERT INTO viewings (property_id, lead_id, viewing_time, status) SELECT 1, id, now() - interval '3 hours', 'ATTENDED' FROM l;

-- STAFF_NUDGE: đã phân công và quá hạn 2 giờ làm việc mà chưa có phản hồi đầu tiên
WITH l AS (
  INSERT INTO leads (name, email, phone, budget, needs, score, level, reason, status, automation_status, assigned_at, response_due_at, created_at)
  VALUES ('Lê Minh Hạn', 'nhadn2457+demo3@gmail.com', '0900000003', 3000000000, '', 55, 'WARM', 'Dữ liệu mẫu', 'NEW', 'COMPLETED', now() - interval '3 hours', now() - interval '1 hour', now() - interval '3 hours')
  RETURNING id)
INSERT INTO viewings (property_id, lead_id, viewing_time, status) SELECT 1, id, now() + interval '3 days', 'NEW' FROM l;

-- ATTENDANCE_CHECK: đã chốt lịch nhưng quá 3 giờ chưa điểm danh
WITH l AS (
  INSERT INTO leads (name, email, phone, budget, needs, score, level, reason, status, automation_status)
  VALUES ('Phạm Thị Điểm Danh', 'nhadn2457+demo4@gmail.com', '0900000004', 2500000000, 'Căn hộ gần chợ', 60, 'WARM', 'Dữ liệu mẫu', 'CONFIRMED', 'COMPLETED')
  RETURNING id)
INSERT INTO viewings (property_id, lead_id, viewing_time, status) SELECT 1, id, now() - interval '3 hours', 'NEW' FROM l;
