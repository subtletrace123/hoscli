-- The NOLOGIN role hoscli_app must be created by the database administrator first.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO hoscli_app;

GRANT SELECT ON accounts TO hoscli_app;
GRANT UPDATE (password_hash, must_change_password, password_changed_at)
  ON accounts TO hoscli_app;

GRANT SELECT, INSERT ON sessions TO hoscli_app;
GRANT UPDATE (revoked_at) ON sessions TO hoscli_app;

GRANT SELECT, INSERT ON reservations TO hoscli_app;
GRANT UPDATE (status) ON reservations TO hoscli_app;

GRANT SELECT, INSERT, UPDATE ON clinic_reservation_counters TO hoscli_app;
GRANT SELECT, INSERT, UPDATE ON login_failure_states TO hoscli_app;
GRANT INSERT ON audit_logs TO hoscli_app;
