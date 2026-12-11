GRANT INSERT ON reservation_events TO hoscli_app;

ALTER TABLE reservation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservation_events FORCE ROW LEVEL SECURITY;
CREATE POLICY reservation_events_clinic_isolation ON reservation_events
  TO hoscli_app
  USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)
  WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);
