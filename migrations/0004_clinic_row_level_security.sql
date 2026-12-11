ALTER TABLE reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY reservations_clinic_isolation ON reservations
  TO hoscli_app
  USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)
  WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);

ALTER TABLE clinic_reservation_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_reservation_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_reservation_counters_clinic_isolation ON clinic_reservation_counters
  TO hoscli_app
  USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)
  WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);
