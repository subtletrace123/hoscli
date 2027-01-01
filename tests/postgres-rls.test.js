const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

const {
  createSqlReservationRepository,
} = require("../src/data/create-sql-reservation-repository");

function createPool({ failOn } = {}) {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (typeof failOn === "string" ? sql === failOn : failOn?.test(sql)) {
        throw new Error("query failed");
      }
      return { rows: [{ id: "reservation-1", clinic_id: "clinic-1" }] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  return { calls, pool: { async connect() { return client; } } };
}

test("every reservation operation sets the clinic RLS context transaction-locally", async (t) => {
  const reservation = {
    patientName: "Synthetic Patient",
    birthDate: "1980-01-01",
    referralCategory: "test",
    visitDate: "2027-01-01",
    visitTime: "09:00",
  };
  const operations = [
    ["create", (repository) => repository.create(reservation, "clinic-1"), /INSERT INTO reservations/i],
    ["list", (repository) => repository.list("clinic-1"), /SELECT id, reservation_number, patient_name, referral_category, visit_date::text AS visit_date, visit_time, status FROM reservations/i],
    ["findById", (repository) => repository.findById("reservation-1", "clinic-1"), /SELECT \* FROM reservations/i],
    ["update", (repository) => repository.update("reservation-1", { status: "cancelled" }, "clinic-1"), /SELECT \* FROM reservations/i],
  ];

  for (const [name, operation, queryPattern] of operations) {
    await t.test(name, async () => {
      const { calls, pool } = createPool();
      const repository = createSqlReservationRepository(pool);

      await operation(repository);

      assert.equal(calls[0].sql, "BEGIN");
      assert.equal(calls[1].sql, "SELECT set_config('app.clinic_id', $1, true)");
      assert.deepEqual(calls[1].parameters, ["clinic-1"]);
      assert.match(calls.find(({ sql }) => queryPattern.test(sql))?.sql ?? "", queryPattern);
      if (name === "update") assert.ok(calls.some(({ sql }) => /UPDATE reservations/i.test(sql)));
      assert.equal(calls.at(-2).sql, "COMMIT");
      assert.equal(calls.at(-1).sql, "RELEASE");
    });
  }
});

test("reservation repository rolls back and releases the client after a scoped query fails", async () => {
  const { calls, pool } = createPool({ failOn: /SELECT id, reservation_number, patient_name, referral_category, visit_date::text AS visit_date, visit_time, status FROM reservations WHERE clinic_id = \$1/ });
  const repository = createSqlReservationRepository(pool);

  await assert.rejects(repository.list("clinic-1"), /query failed/);

  assert.equal(calls.at(-2).sql, "ROLLBACK");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("reservation and counter tables enforce clinic context with forced row-level security", async () => {
  const migration = [
    await readFile("migrations/0004_clinic_row_level_security.sql", "utf8"),
    await readFile("migrations/0005_reservation_event_row_level_security.sql", "utf8"),
  ].join("\n");

  for (const table of ["reservations", "clinic_reservation_counters", "reservation_events"]) {
    assert.match(migration, new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`, "i"));
    assert.match(migration, new RegExp(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`, "i"));
    assert.match(migration, new RegExp(`CREATE POLICY ${table}_clinic_isolation[\\s\\S]*?ON ${table}[\\s\\S]*?TO hoscli_app`, "i"));
    assert.match(migration, new RegExp(`clinic_id = NULLIF\\(current_setting\\('app\\.clinic_id', true\\), ''\\)::uuid`, "i"));
  }
});

test("calendar exceptions enforce row-level security for global reads and role-scoped writes", async () => {
  const migration = [
    await readFile("migrations/0006_calendar_exceptions.sql", "utf8"),
    await readFile("migrations/0007_admin_calendar_closure_management.sql", "utf8"),
  ].join("\n");
  assert.match(migration, /ALTER TABLE calendar_exceptions ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /ALTER TABLE calendar_exceptions FORCE ROW LEVEL SECURITY/i);
  assert.match(migration, /CREATE POLICY calendar_exceptions_read_only[\s\S]*FOR SELECT TO hoscli_app[\s\S]*USING \(true\)/i);
});

test("calendar exception writes require the admin actor role in transaction context", async () => {
  const migration = await readFile("migrations/0007_admin_calendar_closure_management.sql", "utf8");
  assert.match(migration, /GRANT INSERT, DELETE ON calendar_exceptions TO hoscli_app/i);
  assert.match(migration, /CREATE POLICY calendar_exceptions_admin_insert[\s\S]*FOR INSERT TO hoscli_app[\s\S]*WITH CHECK \(current_setting\('app\.actor_role', true\) = 'admin'\)/i);
  assert.match(migration, /CREATE POLICY calendar_exceptions_admin_delete[\s\S]*FOR DELETE TO hoscli_app[\s\S]*USING \(current_setting\('app\.actor_role', true\) = 'admin'\)/i);
});

test("admin TOTP credentials enforce account-scoped RLS and store replay counters", async () => {
  const migration = await readFile("migrations/0008_admin_totp_credentials.sql", "utf8");
  assert.match(migration, /CREATE TABLE admin_totp_credentials[\s\S]*account_id uuid PRIMARY KEY REFERENCES accounts \(id\) ON DELETE CASCADE/i);
  assert.match(migration, /secret_ciphertext text NOT NULL/i);
  assert.match(migration, /last_accepted_counter bigint NOT NULL DEFAULT -1/i);
  assert.match(migration, /ALTER TABLE admin_totp_credentials ENABLE ROW LEVEL SECURITY/i);
  assert.doesNotMatch(migration, /ALTER TABLE admin_totp_credentials FORCE ROW LEVEL SECURITY/i);
  assert.match(migration, /CREATE POLICY admin_totp_credentials_account_scope[\s\S]*FOR SELECT TO hoscli_app[\s\S]*account_id = NULLIF\(current_setting\('app\.account_id', true\), ''\)::uuid/i);
  assert.match(migration, /CREATE POLICY admin_totp_credentials_counter_update[\s\S]*FOR UPDATE TO hoscli_app[\s\S]*account_id = NULLIF\(current_setting\('app\.account_id', true\), ''\)::uuid/i);
});

test("hospital TOTP credentials enforce account-scoped RLS and store replay counters", async () => {
  const migration = await readFile("migrations/0022_hospital_totp_credentials.sql", "utf8");
  assert.match(migration, /CREATE TABLE hospital_totp_credentials[\s\S]*account_id uuid PRIMARY KEY REFERENCES accounts \(id\) ON DELETE CASCADE/i);
  assert.match(migration, /secret_ciphertext text NOT NULL/i);
  assert.match(migration, /last_accepted_counter bigint NOT NULL DEFAULT -1/i);
  assert.match(migration, /ALTER TABLE hospital_totp_credentials ENABLE ROW LEVEL SECURITY/i);
  assert.doesNotMatch(migration, /ALTER TABLE hospital_totp_credentials FORCE ROW LEVEL SECURITY/i);
  assert.match(migration, /CREATE POLICY hospital_totp_credentials_account_scope[\s\S]*FOR SELECT TO hoscli_app[\s\S]*account_id = NULLIF\(current_setting\('app\.account_id', true\), ''\)::uuid/i);
  assert.match(migration, /CREATE POLICY hospital_totp_credentials_counter_update[\s\S]*FOR UPDATE TO hoscli_app[\s\S]*account_id = NULLIF\(current_setting\('app\.account_id', true\), ''\)::uuid/i);
});
