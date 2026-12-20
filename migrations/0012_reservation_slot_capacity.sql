CREATE TABLE reservation_slots (
  visit_date date NOT NULL,
  visit_time time NOT NULL,
  referral_category text NOT NULL CHECK (referral_category IN ('胃', '大腸', '胆嚢', 'ヘルニア', '肛門', '乳腺', 'その他')),
  capacity integer NOT NULL CHECK (capacity >= 0),
  reserved_count integer NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  configured_by_account_id uuid NOT NULL REFERENCES accounts (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (visit_date, visit_time, referral_category),
  CHECK (capacity = 0 OR capacity >= reserved_count)
);

GRANT SELECT, INSERT ON reservation_slots TO hoscli_app;
GRANT UPDATE (capacity, reserved_count, configured_by_account_id, updated_at)
  ON reservation_slots TO hoscli_app;

ALTER TABLE reservation_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservation_slots FORCE ROW LEVEL SECURITY;
CREATE POLICY reservation_slots_read ON reservation_slots
  FOR SELECT TO hoscli_app
  USING (true);
CREATE POLICY reservation_slots_configure ON reservation_slots
  FOR INSERT TO hoscli_app
  WITH CHECK (current_setting('app.actor_role', true) = 'hospital_staff');
CREATE POLICY reservation_slots_counter_update ON reservation_slots
  FOR UPDATE TO hoscli_app
  USING (true)
  WITH CHECK (true);

CREATE FUNCTION enforce_hospital_slot_configuration() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF (
    NEW.capacity IS DISTINCT FROM OLD.capacity OR
    NEW.configured_by_account_id IS DISTINCT FROM OLD.configured_by_account_id
  ) AND current_setting('app.actor_role', true) IS DISTINCT FROM 'hospital_staff' THEN
    RAISE EXCEPTION 'Only hospital staff can configure reservation slots'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER reservation_slots_configuration_guard
  BEFORE UPDATE ON reservation_slots
  FOR EACH ROW EXECUTE FUNCTION enforce_hospital_slot_configuration();
