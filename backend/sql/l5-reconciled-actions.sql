-- One-time recovery of previously reconciled L5 deliveries.
BEGIN;

UPDATE delivery_actions
SET status = 'COMPLETED', updated_at = now()
WHERE workflow = 'L5' AND entity_type = 'FEEDBACK'
  AND status = 'DELIVERED' AND resolved_at IS NOT NULL;

UPDATE feedback_outbox_events e
SET status = 'PENDING', next_attempt_at = now(), last_error = NULL, updated_at = now()
WHERE e.status = 'REVIEW'
  AND EXISTS (
    SELECT 1 FROM delivery_actions a
    WHERE a.workflow = 'L5' AND a.entity_type = 'FEEDBACK' AND a.entity_id = e.feedback_id
      AND a.resolved_at IS NOT NULL AND a.status IN ('COMPLETED', 'FAILED_BEFORE_SEND')
      AND a.resolved_at >= e.updated_at
  )
  AND NOT EXISTS (
    SELECT 1 FROM delivery_actions a
    WHERE a.workflow = 'L5' AND a.entity_type = 'FEEDBACK' AND a.entity_id = e.feedback_id
      AND a.status IN ('STARTED','REVIEW')
  );

COMMIT;
