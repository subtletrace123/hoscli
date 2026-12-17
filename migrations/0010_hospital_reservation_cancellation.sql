CREATE POLICY reservations_hospital_staff_cancel ON reservations
  FOR UPDATE TO hoscli_app
  USING (current_setting('app.actor_role', true) = 'hospital_staff')
  WITH CHECK (current_setting('app.actor_role', true) = 'hospital_staff');
