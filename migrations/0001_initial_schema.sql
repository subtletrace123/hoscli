CREATE TABLE clinics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid REFERENCES clinics (id),
  login_id text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('clinic', 'hospital_staff', 'admin')),
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended')),
  must_change_password boolean NOT NULL DEFAULT false,
  password_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_clinic_role_check CHECK (
    (role = 'clinic' AND clinic_id IS NOT NULL) OR
    (role <> 'clinic' AND clinic_id IS NULL)
  )
);

CREATE INDEX accounts_clinic_id_idx ON accounts (clinic_id)
  WHERE clinic_id IS NOT NULL;

CREATE TABLE sessions (
  id text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  access text CHECK (access IN ('password_change_only')),
  authenticated_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sessions_expiry_check CHECK (expires_at > authenticated_at)
);

CREATE INDEX sessions_account_id_idx ON sessions (account_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics (id),
  reservation_number text NOT NULL,
  patient_name text NOT NULL,
  birth_date date NOT NULL,
  phone_number text,
  referral_category text NOT NULL,
  visit_date date NOT NULL,
  visit_time time NOT NULL,
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by_account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, reservation_number),
  UNIQUE (id, clinic_id)
);

CREATE INDEX reservations_clinic_visit_idx
  ON reservations (clinic_id, visit_date, visit_time);

CREATE TABLE clinic_reservation_counters (
  clinic_id uuid PRIMARY KEY REFERENCES clinics (id) ON DELETE CASCADE,
  last_number bigint NOT NULL CHECK (last_number > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reservation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id uuid NOT NULL,
  clinic_id uuid NOT NULL,
  event_type text NOT NULL
    CHECK (event_type IN ('created', 'updated', 'corrected', 'cancelled')),
  changed_by_role text NOT NULL
    CHECK (changed_by_role IN ('clinic', 'hospital_staff', 'admin')),
  changed_by_account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  previous_values jsonb,
  new_values jsonb,
  FOREIGN KEY (reservation_id, clinic_id)
    REFERENCES reservations (id, clinic_id) ON DELETE RESTRICT
);

CREATE INDEX reservation_events_clinic_time_idx
  ON reservation_events (clinic_id, changed_at DESC);

COMMENT ON TABLE reservations IS
  'Contains patient information. Apply approved retention, access, backup, and deletion policies before real-patient pilot use.';
COMMENT ON TABLE reservation_events IS
  'May contain patient information in snapshots. Minimize fields and apply the same protections and retention controls as reservations.';
