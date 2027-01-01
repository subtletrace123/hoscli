const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

test("runtime database role receives only the CRUD privileges required by repositories", async () => {
  const migration = [
    await readFile("migrations/0003_runtime_role_privileges.sql", "utf8"),
    await readFile("migrations/0005_reservation_event_row_level_security.sql", "utf8"),
    await readFile("migrations/0006_calendar_exceptions.sql", "utf8"),
    await readFile("migrations/0007_admin_calendar_closure_management.sql", "utf8"),
    await readFile("migrations/0008_admin_totp_credentials.sql", "utf8"),
    await readFile("migrations/0013_hospital_reservation_clinic_names.sql", "utf8"),
    await readFile("migrations/0016_clinic_notifications.sql", "utf8"),
    await readFile("migrations/0018_clinic_reschedule_print_jobs.sql", "utf8"),
    await readFile("migrations/0019_print_job_leases.sql", "utf8"),
    await readFile("migrations/0020_print_job_payload_read.sql", "utf8"),
    await readFile("migrations/0021_print_job_event_type_read.sql", "utf8"),
    await readFile("migrations/0022_hospital_totp_credentials.sql", "utf8"),
  ].join("\n");

  assert.match(migration, /REVOKE CREATE ON SCHEMA public FROM PUBLIC/i);
  assert.match(migration, /GRANT USAGE ON SCHEMA public TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT ON accounts TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(password_hash, must_change_password, password_changed_at\)\s+ON accounts TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON sessions TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(revoked_at\) ON sessions TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON reservations TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT \(id, name\) ON clinics TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(status\) ON reservations TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON clinic_reservation_counters TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON login_failure_states TO hoscli_app/i);
  assert.match(migration, /GRANT INSERT ON audit_logs TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT\s+SELECT[^;]*ON audit_logs/i);
  assert.match(migration, /GRANT INSERT ON reservation_events TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON clinic_notifications TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(acknowledged_at\) ON clinic_notifications TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT \(id\) ON reservation_events TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON print_jobs TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(status, attempt_count, updated_at\) ON print_jobs TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(status, attempt_count, updated_at, lease_expires_at\)\s+ON print_jobs TO hoscli_app/i);
  assert.match(migration, /ADD COLUMN lease_expires_at timestamptz/i);
  assert.match(migration, /print_jobs_processing_lease_check/);
  assert.match(migration, /print_jobs_expired_lease_idx[\s\S]*WHERE status = 'processing'/i);
  assert.match(migration, /GRANT SELECT \(changed_at, previous_values, new_values\)\s+ON reservation_events TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT \(event_type\)\s+ON reservation_events TO hoscli_app/i);
  assert.match(migration, /reservation_events_hospital_read[\s\S]*FOR SELECT TO hoscli_app[\s\S]*status = 'processing'/i);
  assert.match(migration, /DROP POLICY reservation_events_clinic_isolation/i);
  assert.match(migration, /GRANT SELECT \(id, clinic_id, reservation_id, event_type, changed_by_role\)\s+ON reservation_events TO hoscli_app/i);
  assert.match(migration, /ALTER TABLE print_jobs ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /status text NOT NULL DEFAULT 'pending'/i);
  assert.match(migration, /reservation_event_id bigint NOT NULL UNIQUE/i);
  assert.match(migration, /print_jobs_clinic_enqueue[\s\S]*app\.clinic_id/i);
  assert.match(migration, /print_jobs_clinic_enqueue[\s\S]*changed_by_role = 'clinic'/i);
  assert.match(migration, /print_jobs_hospital_read[\s\S]*app\.actor_role[^;]*hospital_staff/i);
  assert.doesNotMatch(migration, /GRANT\s+DELETE|GRANT\s+TRUNCATE|GRANT\s+ALL\s+PRIVILEGES/i);
  assert.doesNotMatch(migration, /GRANT\s+UPDATE\s+ON clinic_notifications/i);
  assert.match(migration, /GRANT SELECT ON calendar_exceptions TO hoscli_app/i);
  assert.match(migration, /GRANT INSERT, DELETE ON calendar_exceptions TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT\s+UPDATE[^;]*ON calendar_exceptions/i);
  assert.match(migration, /GRANT SELECT \(account_id, secret_ciphertext, last_accepted_counter\),\s+UPDATE \(last_accepted_counter\) ON admin_totp_credentials TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|DELETE|TRUNCATE)[^;]*ON admin_totp_credentials/i);
  assert.match(migration, /GRANT SELECT \(account_id, secret_ciphertext, last_accepted_counter\),\s+UPDATE \(last_accepted_counter\) ON hospital_totp_credentials TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|DELETE|TRUNCATE)[^;]*ON hospital_totp_credentials/i);
  assert.doesNotMatch(migration, /GRANT\s+ALL\s+PRIVILEGES|GRANT\s+DELETE|GRANT\s+TRUNCATE|GRANT\s+CREATE/i);
  assert.doesNotMatch(migration, /GRANT\s+(?:SELECT|UPDATE|DELETE|ALL\s+PRIVILEGES)\s+ON reservation_events/i);
  assert.doesNotMatch(migration, /GRANT\s+ALL\s+PRIVILEGES|GRANT\s+DELETE|GRANT\s+TRUNCATE|GRANT\s+CREATE/i);
});
