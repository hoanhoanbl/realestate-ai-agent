WITH snapshots AS MATERIALIZED (SELECT l.id AS lead_id,l.name,l.email,l.phone,l.needs,l.status,l.level,l.created_at,l.lost_reason,
 l.assigned_user_id,l.assigned_at,l.response_due_at,l.first_response_at,
 COALESCE(v.id,0) AS viewing_id,v.property_id,v.viewing_time,v.status AS viewing_status,p.status AS property_status,
 v.no_show_at,
 CASE WHEN v.status='NO_SHOW' THEN EXISTS(
   SELECT 1 FROM viewings other WHERE other.lead_id=l.id AND other.id<>v.id AND other.status='NEW'
 ) ELSE false END AS has_open_viewing,
 CASE WHEN v.status='NO_SHOW' THEN EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='REBOOK_INVITE' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)) ELSE false END AS rebook_sent,
 (EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='REMINDER' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)) OR EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='REMINDER_SENT'
 AND v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id)
 AND (e.note IS NULL OR e.note NOT LIKE 'L2 %') AND e.created_at>=COALESCE(
 (SELECT max(r.created_at) FROM lead_events r WHERE r.lead_id=l.id AND r.type='VIEWING_RESCHEDULED'),'-infinity'::timestamptz))) AS reminder_sent,
 (EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='VIEWING_CONFIRMATION_SENT'
 AND e.note='viewing='||v.id::text||';time='||to_char(date_trunc('milliseconds',v.viewing_time) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 AND e.created_at>v.viewing_time-interval '24 hours' AND e.created_at<=statement_timestamp())
 -- Lịch vừa chốt: thư xác nhận đang trên đường gửi. Chờ lượt quét sau để khách không nhận hai thư liền nhau.
 OR EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='STATUS_CHANGED' AND e.note LIKE 'NEW -> CONFIRMED%'
 AND e.created_at>statement_timestamp()-interval '15 minutes')) AS confirmation_covers_reminder,
 EXISTS(SELECT 1 FROM viewing_reschedule_tasks rt WHERE rt.viewing_id=v.id AND rt.status='OPEN') AS has_open_reschedule_request,
 (EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='FEEDBACK' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)) OR EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='FEEDBACK_ASKED'
 AND v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id)
 AND (e.note IS NULL OR e.note NOT LIKE 'L2 %') AND e.created_at>=COALESCE(
 (SELECT max(r.created_at) FROM lead_events r WHERE r.lead_id=l.id AND r.type='VIEWING_RESCHEDULED'),'-infinity'::timestamptz))) AS feedback_asked,
 (SELECT max(e.created_at) FROM lead_events e WHERE e.lead_id=l.id AND e.type='FEEDBACK_ASKED' AND (
 (v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id) AND (e.note IS NULL OR e.note NOT LIKE 'L2 %'))
 OR EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='FEEDBACK' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time) AND e.note='L2 '||t.task_key))) AS feedback_asked_at,
 EXISTS(SELECT 1 FROM feedbacks f WHERE f.lead_id=l.id AND f.submitted_at IS NOT NULL AND
 (split_part(f.token,'_',1)='v'||v.id::text OR ((f.token IS NULL OR f.token !~ '^v[0-9]+_') AND v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id)))) AS has_feedback,
 EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='STAFF_NUDGE' AND t.state='COMPLETED'
 AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',l.assigned_at)) AS staff_nudged,
 (EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='ATTENDANCE_CHECK' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)) OR EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='ATTENDANCE_CHECK_SENT'
 AND v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id)
 AND (e.note IS NULL OR e.note NOT LIKE 'L2 %') AND e.created_at>=COALESCE(
 (SELECT max(r.created_at) FROM lead_events r WHERE r.lead_id=l.id AND r.type='VIEWING_RESCHEDULED'),'-infinity'::timestamptz))) AS attendance_check_sent,
 (SELECT max(e.created_at) FROM lead_events e WHERE e.lead_id=l.id AND e.type='ATTENDANCE_CHECK_SENT' AND (
 (v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id)
 AND (e.note IS NULL OR e.note NOT LIKE 'L2 %') AND e.created_at>=COALESCE((SELECT max(r.created_at) FROM lead_events r WHERE r.lead_id=l.id AND r.type='VIEWING_RESCHEDULED'),'-infinity'::timestamptz))
 OR EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='ATTENDANCE_CHECK' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time) AND e.note='L2 '||t.task_key))) AS attendance_check_at,
 (EXISTS(SELECT 1 FROM followup_tasks t WHERE t.lead_id=l.id AND t.type='ATTENDANCE_ESCALATE' AND t.state='COMPLETED' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)) OR EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='ATTENDANCE_ESCALATED'
 AND v.id=(SELECT min(first_v.id) FROM viewings first_v WHERE first_v.lead_id=l.id)
 AND (e.note IS NULL OR e.note NOT LIKE 'L2 %') AND e.created_at>=COALESCE(
 (SELECT max(r.created_at) FROM lead_events r WHERE r.lead_id=l.id AND r.type='VIEWING_RESCHEDULED'),'-infinity'::timestamptz))) AS attendance_escalated,
 EXISTS(SELECT 1 FROM followup_tasks t JOIN lead_events e ON e.lead_id=t.lead_id AND e.type='LEAD_EXPIRED' AND e.note='L2 '||t.task_key
 WHERE t.lead_id=l.id AND t.type='EXPIRE_LEAD' AND t.viewing_id=v.id AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)) AS expired_for_schedule
 FROM leads l LEFT JOIN viewings v ON v.lead_id=l.id LEFT JOIN properties p ON p.id=v.property_id), due AS (
 SELECT s.*,k.type FROM snapshots s CROSS JOIN (VALUES ('REMINDER'),('FEEDBACK'),('EXPIRE_LEAD'),('ATTENDANCE_CHECK'),('ATTENDANCE_ESCALATE')) k(type)
 WHERE s.viewing_id>0 AND (k.type IN ('REMINDER','EXPIRE_LEAD','ATTENDANCE_CHECK','ATTENDANCE_ESCALATE')
 OR s.viewing_id=(SELECT max(latest_v.id) FROM viewings latest_v WHERE latest_v.lead_id=s.lead_id AND latest_v.status='ATTENDED')) AND CASE k.type
 WHEN 'REMINDER' THEN s.status='CONFIRMED' AND s.viewing_status='NEW' AND COALESCE(s.property_status,'AVAILABLE')<>'SOLD' AND NULLIF(trim(s.email),'') IS NOT NULL AND s.viewing_time BETWEEN now() AND now()+interval '24 hours' AND NOT s.reminder_sent AND NOT s.confirmation_covers_reminder AND NOT s.has_open_reschedule_request
 WHEN 'FEEDBACK' THEN s.status='VIEWED' AND s.viewing_status='ATTENDED' AND NULLIF(trim(s.email),'') IS NOT NULL AND s.viewing_time<now()-interval '2 hours' AND NOT s.feedback_asked AND NOT s.has_feedback
 WHEN 'EXPIRE_LEAD' THEN s.status='NEW' AND s.viewing_status='NEW' AND s.viewing_time<now()
 WHEN 'ATTENDANCE_CHECK' THEN s.status='CONFIRMED' AND s.viewing_status='NEW' AND s.viewing_time<now()-interval '2 hours' AND NOT s.attendance_check_sent
 WHEN 'ATTENDANCE_ESCALATE' THEN s.status='CONFIRMED' AND s.viewing_status='NEW' AND NOT s.attendance_escalated AND s.attendance_check_at<now()-interval '24 hours'
 END
), rebooking AS (
 -- Lượt quét đưa cả ca bị chặn tới claim để ghi lý do đúng một lần.
 -- Không trả địa chỉ cho n8n trước khi start kiểm tra lại dữ liệu hiện tại.
 SELECT 'REBOOK_INVITE' AS type,lead_id,name,NULL::text AS email,phone,needs,level,property_id,
   viewing_time,viewing_id,assigned_user_id,response_due_at,
   no_show_at >= now()-interval '2 hours' AND status NOT IN ('LOST','DEPOSIT','SIGNED')
   AND property_status='AVAILABLE' AND NOT has_open_viewing AND NULLIF(trim(email),'') IS NOT NULL AS ready,
   no_show_at
 FROM snapshots s
 WHERE viewing_status='NO_SHOW' AND viewing_time IS NOT NULL AND no_show_at<=now() AND NOT rebook_sent
 AND NOT EXISTS(SELECT 1 FROM followup_tasks t WHERE t.viewing_id=s.viewing_id
   AND t.type='REBOOK_INVITE' AND t.state='ACTION_DONE')
), candidates AS (
 SELECT type,lead_id,name,email,phone,needs,level,property_id,viewing_time,viewing_id,assigned_user_id,response_due_at FROM due WHERE NOT EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=due.lead_id AND e.type='FOLLOWUP_FAILED' AND e.note LIKE due.type||':%' AND e.created_at>now()-interval '6 hours')
 UNION ALL
 SELECT type,lead_id,name,email,phone,needs,level,property_id,viewing_time,viewing_id,assigned_user_id,response_due_at FROM rebooking
 UNION ALL
 SELECT 'STAFF_NUDGE',l.id,l.name,l.email,l.phone,l.needs,l.level,NULL::int,l.assigned_at,0,l.assigned_user_id,l.response_due_at
 FROM leads l WHERE l.status IN ('CONSULTING','NEW','CONFIRMED','VIEWED') AND l.assigned_at IS NOT NULL AND l.first_response_at IS NULL AND l.response_due_at<=now()
 AND NOT EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='FOLLOWUP_FAILED' AND e.note LIKE 'STAFF_NUDGE:%' AND e.created_at>now()-interval '6 hours' AND e.created_at>=l.assigned_at)
), recoverable AS (
 SELECT t.type,l.id AS lead_id,l.name,l.email,l.phone,l.needs,l.level,v.property_id,t.viewing_time,t.viewing_id,l.assigned_user_id,l.response_due_at
 FROM followup_tasks t JOIN leads l ON l.id=t.lead_id LEFT JOIN viewings v ON v.id=t.viewing_id AND v.lead_id=l.id
 WHERE t.type IN ('REMINDER','FEEDBACK','EXPIRE_LEAD','ATTENDANCE_CHECK','ATTENDANCE_ESCALATE','STAFF_NUDGE','REBOOK_INVITE') AND t.available_at<=now() AND t.lease_until<=now() AND (t.state='ACTION_DONE' OR (
 t.type='EXPIRE_LEAD' AND t.state IN ('CLAIMED','FAILED','ACTION_STARTED') AND l.status='LOST' AND l.lost_reason='EXPIRED' AND v.status='CANCELLED'
 AND date_trunc('milliseconds',t.viewing_time)=date_trunc('milliseconds',v.viewing_time)
 AND EXISTS(SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.type='LEAD_EXPIRED' AND e.note='L2 '||t.task_key)))
), unlocked AS (
 SELECT tasks.*, r.ready IS TRUE AS urgent, r.no_show_at, r.viewing_id IS NOT NULL AS is_rebooking FROM (SELECT * FROM candidates UNION SELECT * FROM recoverable) tasks
 LEFT JOIN rebooking r USING (lead_id,type,viewing_id,viewing_time)
 WHERE NOT EXISTS(SELECT 1 FROM followup_tasks f WHERE f.lead_id=tasks.lead_id AND f.type=tasks.type
 AND (f.type NOT IN ('REMINDER','FEEDBACK','ATTENDANCE_CHECK','ATTENDANCE_ESCALATE','EXPIRE_LEAD','STAFF_NUDGE','REBOOK_INVITE') OR (f.viewing_id=tasks.viewing_id AND date_trunc('milliseconds',f.viewing_time)=date_trunc('milliseconds',tasks.viewing_time)))
 AND (f.state IN ('COMPLETED','REVIEW','CANCELLED') OR f.available_at>now() OR f.lease_until>now()))
), selected AS (
 SELECT * FROM unlocked WHERE urgent
 UNION ALL
 (SELECT * FROM unlocked WHERE NOT urgent
  ORDER BY is_rebooking, no_show_at, lead_id, type, viewing_id LIMIT 50)
), ordered AS (
 SELECT type,lead_id,name,email,phone,needs,level,property_id,viewing_time,viewing_id,assigned_user_id,response_due_at FROM selected
 ORDER BY urgent DESC, is_rebooking, no_show_at, lead_id, type, viewing_id
)
SELECT s.*,NULL::jsonb AS diagnostics FROM ordered s UNION ALL
SELECT 'NO_TASKS',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,
 jsonb_build_object('databaseTime',now(),'totalLeads',(SELECT count(*) FROM leads),'reviewTasks',(SELECT count(*) FROM followup_tasks WHERE state='REVIEW'))
WHERE NOT EXISTS(SELECT 1 FROM selected);
