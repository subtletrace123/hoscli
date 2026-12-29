ALTER TABLE clinic_notifications
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE clinic_notifications
  DROP CONSTRAINT clinic_notifications_notification_type_check;

ALTER TABLE clinic_notifications
  ADD CONSTRAINT clinic_notifications_notification_type_check
  CHECK (notification_type IN ('reservation_cancelled', 'reservation_rescheduled'));
