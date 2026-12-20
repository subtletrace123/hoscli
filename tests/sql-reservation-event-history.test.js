const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlReservationRepository } = require("../src/data/create-sql-reservation-repository");

function createPool({ failEvent = false } = {}) {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (failEvent && /INSERT INTO reservation_events/i.test(sql)) throw new Error("event write failed");
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/INSERT INTO reservations/i.test(sql)) {
        return { rows: [{ id: "reservation-1", clinic_id: "clinic-1", status: "confirmed" }] };
      }
      if (/SELECT \* FROM reservations WHERE id/i.test(sql)) {
        return { rows: [{ id: "reservation-1", clinic_id: "clinic-1", status: "confirmed" }] };
      }
      if (/UPDATE reservations/i.test(sql)) {
        return { rows: [{ id: "reservation-1", clinic_id: "clinic-1", status: "cancelled" }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  return { calls, pool: { async connect() { return client; } } };
}

test("reservation creation records a clinic-scoped event in the same transaction", async () => {
  const { calls, pool } = createPool();
  const repository = createSqlReservationRepository(pool);

  await repository.create({ patientName: "Synthetic Patient" }, "clinic-1", {
    role: "clinic",
    accountId: "account-1",
  });

  assert.equal(calls[0].sql, "BEGIN");
  assert.equal(calls[1].sql, "SELECT set_config('app.clinic_id', $1, true)");
  assert.match(calls[2].sql, /UPDATE reservation_slots/i);
  assert.match(calls[3].sql, /INSERT INTO reservations/i);
  assert.match(calls[4].sql, /INSERT INTO reservation_events/i);
  assert.deepEqual(calls[4].parameters, ["reservation-1", "clinic-1", "created", "clinic", "account-1", null, JSON.stringify({ status: "confirmed" })]);
  assert.equal(calls[5].sql, "COMMIT");
});

test("reservation update records previous and new status in the same transaction", async () => {
  const { calls, pool } = createPool();
  const repository = createSqlReservationRepository(pool);

  await repository.update("reservation-1", { status: "cancelled" }, "clinic-1", {
    role: "clinic",
    accountId: "account-1",
  });

  assert.equal(calls[0].sql, "BEGIN");
  assert.match(calls[2].sql, /SELECT \* FROM reservations WHERE id/i);
  assert.match(calls[3].sql, /UPDATE reservations/i);
  assert.match(calls[4].sql, /UPDATE reservation_slots[\s\S]*reserved_count = reserved_count - 1/i);
  assert.match(calls[5].sql, /INSERT INTO reservation_events/i);
  assert.deepEqual(calls[5].parameters, ["reservation-1", "clinic-1", "cancelled", "clinic", "account-1", JSON.stringify({ status: "confirmed" }), JSON.stringify({ status: "cancelled" })]);
  assert.equal(calls[6].sql, "COMMIT");
});

test("reservation change rolls back when event insertion fails", async () => {
  const { calls, pool } = createPool({ failEvent: true });
  const repository = createSqlReservationRepository(pool);

  await assert.rejects(
    repository.create({ patientName: "Synthetic Patient" }, "clinic-1", { role: "clinic", accountId: "account-1" }),
    /event write failed/,
  );

  assert.equal(calls.at(-1).sql, "ROLLBACK");
  assert.equal(calls.some(({ sql }) => sql === "COMMIT"), false);
});
