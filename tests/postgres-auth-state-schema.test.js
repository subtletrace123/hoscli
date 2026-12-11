const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

test("PostgreSQL auth-state migration persists login failures and audit events", async () => {
  const migration = await readFile("migrations/0002_auth_state.sql", "utf8");

  assert.match(migration, /CREATE TABLE login_failure_states/i);
  assert.match(migration, /account_id uuid PRIMARY KEY REFERENCES accounts/i);
  assert.match(migration, /consecutive_failures integer NOT NULL/i);
  assert.match(migration, /blocked_until timestamptz/i);
  assert.match(migration, /CREATE TABLE audit_logs/i);
  assert.match(migration, /event_type text NOT NULL/i);
  assert.match(migration, /details jsonb NOT NULL/i);
});
