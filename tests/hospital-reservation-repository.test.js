const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");
const { createSqlReservationRepository } = require("../src/data/create-sql-reservation-repository");

function createPool() {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      return { rows: [{ id: "reservation-1", clinic_id: "clinic-1" }] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  return { calls, pool: { async connect() { return client; } } };
}

test("hospital reservation list uses a transaction-local hospital role and bounded query", async () => {
  const { calls, pool } = createPool();
  const repository = createSqlReservationRepository(pool);

  const result = await repository.listForHospital({ limit: 25, offset: 50 });

  assert.equal(result.length, 1);
  assert.equal(calls[0].sql, "BEGIN");
  assert.equal(calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  assert.deepEqual(calls[1].parameters, ["hospital_staff"]);
  assert.match(calls[2].sql, /SELECT \* FROM reservations ORDER BY visit_date, visit_time, id LIMIT \$1 OFFSET \$2/i);
  assert.deepEqual(calls[2].parameters, [25, 50]);
  assert.equal(calls.at(-2).sql, "COMMIT");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("hospital reservation list RLS policy permits only hospital staff reads", async () => {
  const migration = await readFile("migrations/0009_hospital_reservation_read.sql", "utf8");
  assert.match(migration, /CREATE POLICY reservations_hospital_staff_read[\s\S]*FOR SELECT TO hoscli_app[\s\S]*USING \(current_setting\('app\.actor_role', true\) = 'hospital_staff'\)/i);
  assert.doesNotMatch(migration, /FOR (?:ALL|INSERT|UPDATE|DELETE)/i);
});

test("hospital cancellation scopes update and history to the reservation clinic", async () => {
  const calls = [];
  const previous = { id: "reservation-1", clinic_id: "clinic-1", status: "confirmed" };
  const updated = { ...previous, status: "cancelled" };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservations/i.test(sql)) return { rows: [updated] };
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  const result = await repository.cancelForHospital("reservation-1", { role: "hospital_staff", accountId: "staff-1" });

  assert.deepEqual(result, updated);
  assert.equal(calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  assert.equal(calls[2].sql, "SELECT * FROM reservations WHERE id = $1 FOR UPDATE");
  assert.deepEqual(calls[2].parameters, ["reservation-1"]);
  assert.equal(calls[3].sql, "SELECT set_config('app.clinic_id', $1, true)");
  assert.deepEqual(calls[3].parameters, ["clinic-1"]);
  assert.deepEqual(calls[4].parameters, ["cancelled", "reservation-1", "clinic-1"]);
  const event = calls.find(({ sql }) => /INSERT INTO reservation_events/i.test(sql));
  assert.deepEqual(event.parameters.slice(0, 5), ["reservation-1", "clinic-1", "cancelled", "hospital_staff", "staff-1"]);
  assert.deepEqual(JSON.parse(event.parameters[5]), { status: "confirmed" });
  assert.deepEqual(JSON.parse(event.parameters[6]), { status: "cancelled" });
  assert.equal(calls.at(-2).sql, "COMMIT");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("hospital cancellation does not update or duplicate history for missing or cancelled reservations", async (t) => {
  for (const [name, previous] of [
    ["missing", null],
    ["already cancelled", { id: "reservation-1", clinic_id: "clinic-1", status: "cancelled" }],
  ]) await t.test(name, async () => {
    const calls = [];
    const client = {
      async query(sql, parameters = []) {
        calls.push({ sql, parameters });
        if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: previous ? [previous] : [] };
        return { rows: [] };
      },
      release() {},
    };
    const repository = createSqlReservationRepository({ async connect() { return client; } });

    const result = await repository.cancelForHospital("reservation-1", { role: "hospital_staff", accountId: "staff-1" });

    assert.deepEqual(result, previous);
    assert.equal(calls.some(({ sql }) => /UPDATE reservations|INSERT INTO reservation_events/i.test(sql)), false);
  });
});

test("hospital cancellation RLS permits hospital staff updates only", async () => {
  const migration = await readFile("migrations/0010_hospital_reservation_cancellation.sql", "utf8");
  assert.match(migration, /CREATE POLICY reservations_hospital_staff_cancel[\s\S]*FOR UPDATE TO hoscli_app[\s\S]*USING \(current_setting\('app\.actor_role', true\) = 'hospital_staff'\)[\s\S]*WITH CHECK \(current_setting\('app\.actor_role', true\) = 'hospital_staff'\)/i);
});
