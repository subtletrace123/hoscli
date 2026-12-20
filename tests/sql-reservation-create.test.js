const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlReservationRepository } = require("../src/data/create-sql-reservation-repository");
const { createQueryPool } = require("./helpers/create-query-pool");

test("reservation insert atomically allocates a clinic number and persists fields", async () => {
  const calls = [];
  const created = { id: "reservation-1", clinicId: "clinic-1" };
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [created] };
    },
  }));
  const reservation = {
    reservationNumber: "CLIENT-CHOSEN",
    patientName: "Yamada Hanako",
    birthDate: "1980-01-02",
    phoneNumber: null,
    referralCategory: "general",
    visitDate: "2027-01-15",
    visitTime: "09:30",
  };

  const result = await repository.create(reservation, "clinic-1");

  assert.equal(result, created);
  assert.match(calls[0].sql, /UPDATE reservation_slots[\s\S]*capacity > reserved_count/i);
  assert.deepEqual(calls[0].parameters, ["2027-01-15", "09:30", "general"]);
  assert.match(calls[1].sql, /INSERT INTO clinic_reservation_counters/i);
  assert.match(calls[1].sql, /ON CONFLICT \(clinic_id\) DO UPDATE/i);
  assert.match(calls[1].sql, /INSERT INTO reservations/i);
  assert.match(calls[1].sql, /lpad\(.*last_number/i);
  assert.match(calls[1].sql, /RETURNING \*/i);
  assert.deepEqual(calls[1].parameters, [
    "clinic-1", "Yamada Hanako", "1980-01-02", null,
    "general", "2027-01-15", "09:30",
  ]);
  assert.doesNotMatch(calls[1].sql, /reservation\.reservationNumber/i);
});
