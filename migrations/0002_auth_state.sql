CREATE TABLE login_failure_states (
  account_id uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  restriction_stage integer NOT NULL DEFAULT 0 CHECK (restriction_stage BETWEEN 0 AND 3),
  blocked_until timestamptz,
  last_failed_at timestamptz
);

CREATE INDEX login_failure_states_blocked_until_idx
  ON login_failure_states (blocked_until)
  WHERE blocked_until IS NOT NULL;

CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL,
  account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
  clinic_id uuid REFERENCES clinics (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_account_created_at_idx ON audit_logs (account_id, created_at DESC);
CREATE INDEX audit_logs_clinic_created_at_idx ON audit_logs (clinic_id, created_at DESC);

COMMENT ON TABLE audit_logs IS
  'Security and operational audit events. Minimize identifying details and apply approved retention and access controls.';
