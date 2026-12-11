const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

const migrationPath = "migrations/0001_initial_schema.sql";

test("initial PostgreSQL migration defines clinic-scoped accounts, sessions, reservations, and history", async () => {
  const migration = await readFile(migrationPath, "utf8");

  for (const table of ["clinics", "accounts", "sessions", "reservations", "clinic_reservation_counters", "reservation_events"]) {
    assert.match(migration, new RegExp(`CREATE TABLE ${table}\\s*\\(`, "i"));
  }
  assert.match(migration, /UNIQUE\s*\(clinic_id, reservation_number\)/i);
  assert.match(migration, /clinic_id uuid NOT NULL REFERENCES clinics\s*\(id\)/i);
  assert.match(migration, /patient_name/);
  assert.match(migration, /birth_date/);
  assert.match(migration, /visit_date/);
  assert.match(migration, /visit_time/);
  assert.match(migration, /version/);
  assert.match(migration, /reservation_events[\s\S]*reservation_id[\s\S]*changed_by_role[\s\S]*changed_at/i);
});
