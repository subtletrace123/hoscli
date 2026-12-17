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
