BEGIN;
SET LOCAL jit = off;
CREATE TEMP TABLE properties(id int,status text DEFAULT 'AVAILABLE') ON COMMIT DROP;
CREATE TEMP TABLE leads(id int,name text,email text,phone text,needs text,level text,status text,created_at timestamptz,consent_marketing boolean,lost_reason text,assigned_user_id int,assigned_at timestamptz,response_due_at timestamptz,first_response_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE viewings(id int,lead_id int,property_id int,viewing_time timestamptz,status text DEFAULT 'NEW',no_show_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE viewing_reschedule_tasks(id int,viewing_id int,status text) ON COMMIT DROP;
CREATE TEMP TABLE lead_events(lead_id int,type text,note text,created_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE feedbacks(lead_id int,submitted_at timestamptz,token text) ON COMMIT DROP;
CREATE TEMP TABLE followup_tasks(lead_id int,type text,viewing_id int,viewing_time timestamptz,state text,available_at timestamptz,lease_until timestamptz,task_key text) ON COMMIT DROP;

INSERT INTO properties VALUES (1,'AVAILABLE'),(2,'SOLD');

-- Nhóm 1: các ca lõi L2 (REMINDER, FEEDBACK, STAFF_NUDGE, cooldown, REVIEW, ACTION_DONE recovery)
-- Lead 2, 3, 9 là VIEWED/ATTENDED đã hỏi cảm nhận (quy tắc hiện hành KHÔNG chọn WARM_NUDGE/HOT_NUDGE/COLD_NURTURE).
INSERT INTO leads
SELECT id,'Test','test@example.invalid','0900000000','',
 CASE WHEN id IN (2,3,9) THEN 'WARM' ELSE 'HOT' END,
 CASE WHEN id=4 THEN 'NEW' WHEN id IN (2,3,5,9) THEN 'VIEWED' WHEN id=13 THEN 'SIGNED' ELSE 'CONFIRMED' END,
 now()-interval '4 days',id<>3,NULL
FROM generate_series(1,16) id;
UPDATE leads SET assigned_at=now()-interval '3 hours',response_due_at=now()-interval '1 hour' WHERE id=4;

INSERT INTO viewings(id,lead_id,property_id,viewing_time)
SELECT id,id,CASE WHEN id=14 THEN 2 ELSE 1 END,CASE WHEN id IN (2,3,9) THEN now()-interval '6 days'
 WHEN id=5 THEN now()-interval '3 hours' WHEN id=4 THEN now()+interval '3 days'
 WHEN id=13 THEN now()-interval '2 days' ELSE now()+interval '5 hours' END
FROM generate_series(1,16) id WHERE id<>11;
INSERT INTO viewings VALUES(11,11,1,now()+interval '6 hours');
UPDATE viewings SET status='ATTENDED' WHERE lead_id IN (2,3,5,9);

-- Lead 14: căn SOLD -> phải bị chặn REMINDER
-- Lead 15: có VIEWING_CONFIRMATION_SENT trong vòng 24h (FE-54) -> phải bị chặn REMINDER
-- Lead 16: có viewing_reschedule_tasks OPEN -> phải tạm hoãn REMINDER
INSERT INTO lead_events SELECT id,'FEEDBACK_ASKED','test',now()-interval '4 days' FROM generate_series(2,3) id;
INSERT INTO lead_events VALUES(9,'FEEDBACK_ASKED','test',now()-interval '4 days');
INSERT INTO feedbacks VALUES(9,now()-interval '1 day');
INSERT INTO lead_events VALUES
 (6,'REMINDER_SENT','legacy',now()-interval '1 day'),(6,'VIEWING_RESCHEDULED','changed',now()-interval '1 hour'),
 (7,'FOLLOWUP_FAILED','REMINDER: failed',now()-interval '1 hour'),
 (8,'FOLLOWUP_FAILED','OTHER: failed',now()-interval '1 hour'),
 (10,'VIEWING_RESCHEDULED','changed',now()-interval '1 hour'),
 (10,'REMINDER_SENT','L2 REMINDER:10:10:old-time',now()),
 (15,'VIEWING_CONFIRMATION_SENT','viewing=15;time='||to_char(date_trunc('milliseconds',(SELECT viewing_time FROM viewings WHERE id=15)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),now()-interval '1 hour');
INSERT INTO viewing_reschedule_tasks VALUES (1,16,'OPEN');
INSERT INTO followup_tasks VALUES
 (10,'REMINDER',10,now()+interval '4 hours','COMPLETED',now(),now(),'REMINDER:10:10:old'),
 (11,'REMINDER',11,now()+interval '4 hours','ACTION_DONE',now()-interval '1 hour',now()-interval '1 hour','REMINDER:11:11:old'),
 (12,'REMINDER',12,now()+interval '5 hours','REVIEW',now(),now()-interval '1 hour','REMINDER:12:12:rev'),
 (13,'FEEDBACK',13,now()-interval '2 days','ACTION_DONE',now()-interval '1 hour',now()-interval '1 hour','FEEDBACK:13:13:done'),
 -- Nhóm tác vụ marketing lịch sử cũ (tách biệt khỏi ứng viên mới): tuyệt đối không được L2 chọn lại
 (2,'WARM_NUDGE',2,now()-interval '6 days','FAILED',now()-interval '1 hour',now()-interval '1 hour','WARM_NUDGE:2'),
 (3,'COLD_NURTURE',3,now()-interval '6 days','ACTION_DONE',now()-interval '1 hour',now()-interval '1 hour','COLD_NURTURE:3'),
 (9,'HOT_NUDGE',9,now()-interval '6 days','CLAIMED',now()-interval '1 hour',now()-interval '1 hour','HOT_NUDGE:9');

CREATE TEMP VIEW selected_tasks AS
-- SELECTOR
;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE type IN ('WARM_NUDGE','HOT_NUDGE','COLD_NURTURE')) THEN RAISE EXCEPTION 'Retired marketing types must never be selected by L2'; END IF;
 IF (SELECT count(*) FROM selected_tasks) <> 9 THEN RAISE EXCEPTION 'Expected nine tasks, got %',(SELECT count(*) FROM selected_tasks); END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (2,3,7,9,12,14,15,16)) THEN RAISE EXCEPTION 'Marketing/SOLD/FE-54/reschedule/cooldown/REVIEW filter failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=8 AND type='REMINDER') THEN RAISE EXCEPTION 'Unrelated failure must not block reminder'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=10 AND type='REMINDER') THEN RAISE EXCEPTION 'Old reminder completion must not suppress rescheduled viewing'; END IF;
 IF (SELECT count(*) FROM selected_tasks WHERE lead_id=11) <> 2 THEN RAISE EXCEPTION 'Expected old metadata recovery and new reminder'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=13 AND type='FEEDBACK') THEN RAISE EXCEPTION 'Must recover metadata even after lead progressed'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks GROUP BY type,lead_id,viewing_id,viewing_time HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate task'; END IF;
END $$;

-- Nhóm 2: quy tắc điểm danh và nhắc lại khi đổi giờ
INSERT INTO leads SELECT id,'Attendance test','attendance@example.invalid','','','HOT','CONFIRMED',now()-interval '4 days',true,NULL FROM generate_series(20,26) id;
INSERT INTO viewings(id,lead_id,property_id,viewing_time,status)
 SELECT id,id,1,now()-interval '2 days',CASE WHEN id=22 THEN 'CANCELLED' ELSE 'NEW' END FROM generate_series(20,26) id;
INSERT INTO lead_events VALUES
 (21,'ATTENDANCE_CHECK_SENT','legacy',now()-interval '25 hours'),
 (23,'ATTENDANCE_CHECK_SENT','legacy',now()-interval '25 hours'),
 (23,'VIEWING_RESCHEDULED','changed',now()-interval '1 hour'),
 (24,'ATTENDANCE_CHECK_SENT','L2 ATTENDANCE_CHECK:24:24:old-time',now()-interval '25 hours'),
 (24,'ATTENDANCE_ESCALATED','L2 ATTENDANCE_ESCALATE:24:24:old-time',now()),
 (25,'ATTENDANCE_CHECK_SENT','L2 ATTENDANCE_CHECK:25:25:current-time',now()-interval '25 hours'),
 (26,'ATTENDANCE_CHECK_SENT','legacy',now()-interval '25 hours'),
 (26,'ATTENDANCE_ESCALATED','legacy',now());
INSERT INTO followup_tasks(lead_id,type,viewing_id,viewing_time,state,available_at,lease_until,task_key) VALUES
 (24,'ATTENDANCE_CHECK',24,now()-interval '3 days','COMPLETED',now(),now(),'ATTENDANCE_CHECK:24:24:old-time'),
 (24,'ATTENDANCE_ESCALATE',24,now()-interval '3 days','COMPLETED',now(),now(),'ATTENDANCE_ESCALATE:24:24:old-time'),
 (25,'ATTENDANCE_CHECK',25,date_trunc('milliseconds',now()-interval '2 days'),'COMPLETED',now(),now(),'ATTENDANCE_CHECK:25:25:current-time');
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id BETWEEN 20 AND 26 AND type='FEEDBACK') THEN RAISE EXCEPTION 'Unconfirmed attendance must not receive feedback surveys'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=20 AND type='ATTENDANCE_CHECK') THEN RAISE EXCEPTION 'Missing attendance reminder'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (21,25) AND type='ATTENDANCE_ESCALATE' GROUP BY type HAVING count(*)=2) THEN RAISE EXCEPTION 'Missing escalation for legacy or task-based reminders'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (22,26)) THEN RAISE EXCEPTION 'Cancelled or already escalated viewing selected'; END IF;
 IF (SELECT count(*) FROM selected_tasks WHERE lead_id IN (23,24) AND type='ATTENDANCE_CHECK')<>2 THEN RAISE EXCEPTION 'Rescheduled reminders must be allowed again'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (23,24) AND type='ATTENDANCE_ESCALATE') THEN RAISE EXCEPTION 'Old schedule reminder must not trigger escalation'; END IF;
END $$;

-- Nhóm 3: quá hạn duyệt (EXPIRE_LEAD), hạn phản hồi (STAFF_NUDGE) và lịch sử im lặng (do L9 xử lý, không chọn ở L2)
INSERT INTO leads(id,name,email,phone,needs,level,status,created_at,consent_marketing,lost_reason)
 SELECT id,'Core test','core@example.invalid','','',
 CASE WHEN id IN (40,45,47,48,50,51) THEN 'COLD' WHEN id=59 THEN 'WARM' ELSE 'HOT' END,
 CASE WHEN id IN (44,45,46,47,48,49,50,51,59) THEN 'VIEWED' WHEN id BETWEEN 54 AND 57 THEN 'LOST' WHEN id=42 THEN 'CONFIRMED' ELSE 'NEW' END,
 CASE WHEN id=43 THEN now()-interval '1 day' ELSE now()-interval '4 days' END,
 id NOT IN (46,47),CASE WHEN id IN (54,56,57) THEN 'EXPIRED' WHEN id=55 THEN 'NOT_INTERESTED' ELSE NULL END
 FROM generate_series(40,60) id;
UPDATE leads SET assigned_at=now()-interval '3 hours',response_due_at=now()-interval '1 hour' WHERE id IN (40,53);
INSERT INTO viewings(id,lead_id,property_id,viewing_time,status)
 SELECT id,id,1,CASE WHEN id IN (40,43) THEN now()+interval '2 days' WHEN id=53 THEN now() WHEN id=60 THEN NULL ELSE now()-interval '6 days' END,
 CASE WHEN id IN (44,45,46,47,48,49,50,51,59) THEN 'ATTENDED' WHEN id=52 OR id BETWEEN 54 AND 57 THEN 'CANCELLED' ELSE 'NEW' END
 FROM generate_series(40,60) id;
INSERT INTO lead_events SELECT id,'FEEDBACK_ASKED','fixture',now()-interval '4 days' FROM generate_series(44,51) id;
INSERT INTO feedbacks VALUES(48,now());
INSERT INTO followup_tasks(lead_id,type,viewing_id,viewing_time,state,available_at,lease_until,task_key)
 SELECT id,'EXPIRE_LEAD',id,date_trunc('milliseconds',now()-interval '6 days'),CASE WHEN id=57 THEN 'REVIEW' ELSE 'FAILED' END,now()-interval '1 hour',now()-interval '1 hour','EXPIRE_LEAD:'||id
 FROM generate_series(54,57) id;
INSERT INTO lead_events SELECT id,'LEAD_EXPIRED','L2 EXPIRE_LEAD:'||id,now()-interval '7 hours' FROM generate_series(54,57) id WHERE id<>56;
INSERT INTO followup_tasks VALUES(58,'EXPIRE_LEAD',58,date_trunc('milliseconds',now()-interval '6 days'),'CLAIMED',now(),now()+interval '1 hour','EXPIRE_LEAD:58');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=40 AND type='STAFF_NUDGE') THEN RAISE EXCEPTION 'Must nudge overdue NEW lead before viewing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=41 AND type='EXPIRE_LEAD') THEN RAISE EXCEPTION 'Must expire past NEW appointment'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=41 AND type='STAFF_NUDGE') THEN RAISE EXCEPTION 'Expired appointment must not receive approval nudge'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (43,44,45,46,47,48,49,50,51,52,55,56,57,58,60)) THEN RAISE EXCEPTION 'Silent/expiry/lock guard failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=59 AND type='FEEDBACK') THEN RAISE EXCEPTION 'Attended lead without feedback asked must still get FEEDBACK'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=42 AND type='EXPIRE_LEAD') THEN RAISE EXCEPTION 'Do not expire confirmed attendance'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=54 AND type='EXPIRE_LEAD') THEN RAISE EXCEPTION 'Must resume failed expiry notification after closure'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=53 AND type='STAFF_NUDGE') OR EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=53 AND type='EXPIRE_LEAD') THEN RAISE EXCEPTION 'Boundary time mismatch'; END IF;
END $$;

-- Nhóm 4: hỏi cảm nhận theo buổi đã xem gần nhất, thư chốt lịch lỗi hoặc đang gửi, khách không có email, phiên phụ trách mới
INSERT INTO leads(id,name,email,status,created_at) SELECT id,'Test',CASE WHEN id=74 THEN ' ' ELSE 'test@example.invalid' END,
 CASE WHEN id=70 THEN 'VIEWED' WHEN id=75 THEN 'CONSULTING' ELSE 'CONFIRMED' END,now()-interval '9 days' FROM generate_series(70,76) id;
INSERT INTO viewings(id,lead_id,property_id,viewing_time,status) VALUES
 (700,70,1,now()-interval '8 days','ATTENDED'),(701,70,1,now()-interval '2 days','ATTENDED'),(702,70,1,now()-interval '1 day','CANCELLED'),
 (71,71,1,now()+interval '5 hours','NEW'),(72,72,1,now()+interval '5 hours','NEW'),
 (76,76,1,now()+interval '5 hours','NEW'),(73,73,1,now()-interval '3 hours','NEW'),(74,74,1,now()+interval '5 hours','NEW');
INSERT INTO lead_events VALUES
 (71,'STATUS_CHANGED','NEW -> CONFIRMED: Duyệt lịch',now()-interval '40 minutes'),(71,'VIEWING_CONFIRMATION_FAILED','viewing=71;reason=SMTP',now()-interval '39 minutes'),
 (72,'STATUS_CHANGED','NEW -> CONFIRMED: Duyệt lịch',now()-interval '1 minute'),
 (76,'STATUS_CHANGED','CONSULTING -> CONFIRMED: Sale đặt lịch hộ khách',now()-interval '1 minute'),
 (73,'VIEWING_CONFIRMATION_FAILED','viewing=73;reason=SMTP',now()-interval '4 hours');
UPDATE leads SET assigned_at=now()-interval '3 hours',response_due_at=now()-interval '1 hour' WHERE id=75;
INSERT INTO followup_tasks VALUES(75,'STAFF_NUDGE',0,now()-interval '5 days','COMPLETED',now(),now(),'STAFF_NUDGE:75:0:old-session');
DO $$ BEGIN
 IF (SELECT array_agg(viewing_id) FROM selected_tasks WHERE lead_id=70 AND type='FEEDBACK')<>ARRAY[701] THEN RAISE EXCEPTION 'Feedback must use the latest attended viewing even when a later viewing was cancelled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=71 AND type='REMINDER') THEN RAISE EXCEPTION 'Failed confirmation must still get the reminder'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (72,76)) THEN RAISE EXCEPTION 'Confirmation still being sent: reminder must wait for the next scan'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=73 AND type='ATTENDANCE_CHECK') THEN RAISE EXCEPTION 'Failed confirmation must still get the attendance check'; END IF;
 IF EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=74) THEN RAISE EXCEPTION 'Customer without email must not be selected for a mail'; END IF;
 IF NOT EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id=75 AND type='STAFF_NUDGE') THEN RAISE EXCEPTION 'A new assignment session must be nudged again'; END IF;
END $$;

TRUNCATE pg_temp.leads,pg_temp.viewings,pg_temp.viewing_reschedule_tasks,pg_temp.lead_events,pg_temp.feedbacks,pg_temp.followup_tasks;
DO $$ BEGIN
 IF (SELECT count(*) FROM selected_tasks WHERE type='NO_TASKS' AND lead_id IS NULL) <> 1 THEN RAISE EXCEPTION 'Empty selection must produce exactly one NO_TASKS row'; END IF;
END $$;
-- FE-46: 101 lịch vắng mới, một lịch cũ không có mốc điểm danh và một lịch đổi giờ ngay.
INSERT INTO leads(id,name,email,status,created_at)
 SELECT id,'Test','test@example.invalid','CONSULTING',now()-interval '1 day' FROM generate_series(101,203) id;
INSERT INTO viewings(id,lead_id,property_id,viewing_time,status,no_show_at)
 SELECT id,id,1,now()-interval '6 hours',CASE WHEN id=203 THEN 'NEW' ELSE 'NO_SHOW' END,
 CASE WHEN id=202 THEN NULL ELSE now()-(id-100)*interval '1 minute' END FROM generate_series(101,203) id;
DO $$ BEGIN
 IF (SELECT count(*) FROM selected_tasks WHERE type='REBOOK_INVITE')<>101
 OR EXISTS(SELECT 1 FROM selected_tasks WHERE lead_id IN (202,203) OR email IS NOT NULL)
 THEN RAISE EXCEPTION 'FE-46: batch must include all 101 eligible visits'; END IF;
END $$;
INSERT INTO followup_tasks(lead_id,type,viewing_id,viewing_time,state,available_at,lease_until,task_key)
 SELECT lead_id,type,viewing_id,viewing_time,'COMPLETED',now(),now(),'done:'||viewing_id FROM selected_tasks;
DO $$ BEGIN
 IF (SELECT count(*) FROM selected_tasks)<>1 OR NOT EXISTS(
   SELECT 1 FROM selected_tasks WHERE type='NO_TASKS')
 THEN RAISE EXCEPTION 'FE-46: completed visits must not be selected again'; END IF;
END $$;
ROLLBACK;
