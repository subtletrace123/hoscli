const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

test("runtime database role receives only the CRUD privileges required by repositories", async () => {
  const migration = await readFile("migrations/0003_runtime_role_privileges.sql", "utf8");

  assert.match(migration, /REVOKE CREATE ON SCHEMA public FROM PUBLIC/i);
  assert.match(migration, /GRANT USAGE ON SCHEMA public TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT ON accounts TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(password_hash, must_change_password, password_changed_at\)\s+ON accounts TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON sessions TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(revoked_at\) ON sessions TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON reservations TO hoscli_app/i);
  assert.match(migration, /GRANT UPDATE \(status\) ON reservations TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON clinic_reservation_counters TO hoscli_app/i);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON login_failure_states TO hoscli_app/i);
  assert.match(migration, /GRANT INSERT ON audit_logs TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT\s+ALL\s+PRIVILEGES|GRANT\s+DELETE|GRANT\s+TRUNCATE|GRANT\s+CREATE/i);
});
