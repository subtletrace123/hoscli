CREATE TABLE print_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  reservation_event_id bigint NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (reservation_id, clinic_id)
    REFERENCES reservations (id, clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (reservation_event_id, clinic_id, reservation_id)
    REFERENCES reservation_events (id, clinic_id, reservation_id) ON DELETE RESTRICT
);

CREATE INDEX print_jobs_pending_idx
  ON print_jobs (created_at, id)
  WHERE status = 'pending';

GRANT SELECT, INSERT ON print_jobs TO hoscli_app;
GRANT UPDATE (status, attempt_count, updated_at) ON print_jobs TO hoscli_app;
GRANT SELECT (id, clinic_id, reservation_id, event_type, changed_by_role)
  ON reservation_events TO hoscli_app;

ALTER TABLE print_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_jobs FORCE ROW LEVEL SECURITY;

CREATE POLICY print_jobs_hospital_read ON print_jobs
  FOR SELECT TO hoscli_app
  USING (current_setting('app.actor_role', true) = 'hospital_staff');

CREATE POLICY print_jobs_clinic_enqueue ON print_jobs
  FOR INSERT TO hoscli_app
  WITH CHECK (
    clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM reservation_events
      WHERE reservation_events.id = print_jobs.reservation_event_id
        AND reservation_events.clinic_id = print_jobs.clinic_id
        AND reservation_events.reservation_id = print_jobs.reservation_id
        AND reservation_events.event_type = 'rescheduled'
        AND reservation_events.changed_by_role = 'clinic'
    )
  );

CREATE POLICY print_jobs_hospital_update ON print_jobs
  FOR UPDATE TO hoscli_app
  USING (current_setting('app.actor_role', true) = 'hospital_staff')
  WITH CHECK (current_setting('app.actor_role', true) = 'hospital_staff');

COMMENT ON TABLE print_jobs IS
  'Durable outbox for clinic-originated reservation reschedules. Jobs contain references only; patient data remains in protected reservation tables.';
