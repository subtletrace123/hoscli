ALTER TABLE reservation_events
  ADD CONSTRAINT reservation_events_notification_scope_key
  UNIQUE (id, clinic_id, reservation_id);

CREATE TABLE clinic_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics (id),
  reservation_id uuid NOT NULL,
  reservation_event_id bigint NOT NULL UNIQUE,
  notification_type text NOT NULL CHECK (notification_type IN ('reservation_cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  FOREIGN KEY (reservation_id, clinic_id)
    REFERENCES reservations (id, clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (reservation_event_id, clinic_id, reservation_id)
    REFERENCES reservation_events (id, clinic_id, reservation_id) ON DELETE RESTRICT
);

CREATE INDEX clinic_notifications_clinic_created_idx
  ON clinic_notifications (clinic_id, created_at DESC, id);

GRANT SELECT, INSERT ON clinic_notifications TO hoscli_app;
GRANT UPDATE (acknowledged_at) ON clinic_notifications TO hoscli_app;
GRANT SELECT (id) ON reservation_events TO hoscli_app;

ALTER TABLE clinic_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_notifications FORCE ROW LEVEL SECURITY;

CREATE POLICY clinic_notifications_clinic_read ON clinic_notifications
  FOR SELECT TO hoscli_app
  USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);

CREATE POLICY clinic_notifications_clinic_acknowledge ON clinic_notifications
  FOR UPDATE TO hoscli_app
  USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)
  WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);

CREATE POLICY clinic_notifications_hospital_insert ON clinic_notifications
  FOR INSERT TO hoscli_app
  WITH CHECK (
    current_setting('app.actor_role', true) = 'hospital_staff'
    AND clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid
  );
