GRANT SELECT (changed_at, previous_values, new_values)
  ON reservation_events TO hoscli_app;

DROP POLICY reservation_events_clinic_isolation ON reservation_events;
CREATE POLICY reservation_events_clinic_isolation ON reservation_events
  TO hoscli_app
  USING (
    current_setting('app.actor_role', true) IS DISTINCT FROM 'hospital_staff'
    AND clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid
  )
  WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);

CREATE POLICY reservation_events_hospital_read ON reservation_events
  FOR SELECT TO hoscli_app
  USING (
    current_setting('app.actor_role', true) = 'hospital_staff'
    AND (
      (
        reservation_events.changed_by_role = 'hospital_staff'
        AND reservation_events.clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid
      )
      OR EXISTS (
        SELECT 1 FROM print_jobs
        WHERE print_jobs.reservation_event_id = reservation_events.id
          AND print_jobs.status = 'processing'
      )
    )
  );
