CREATE POLICY reservations_hospital_staff_read ON reservations
  FOR SELECT TO hoscli_app
  USING (current_setting('app.actor_role', true) = 'hospital_staff');
