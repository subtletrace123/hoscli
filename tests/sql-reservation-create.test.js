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
    "general", "2027-01-15", "09:30", null,
  ]);
  assert.doesNotMatch(calls[1].sql, /reservation\.reservationNumber/i);
});

test("reservation retry with the same clinic key and payload returns the existing reservation", async () => {
  const calls = [];
  const existing = {
    id: "reservation-1", clinic_id: "clinic-1", patient_name: "Synthetic Patient",
    birth_date: "1980-01-02", phone_number: null, referral_category: "general",
    visit_date: "2027-01-15", visit_time: "09:30", status: "confirmed",
  };
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      if (/FROM reservations WHERE clinic_id = \$1 AND idempotency_key = \$2/.test(sql)) {
        return { rows: [existing] };
      }
      return { rows: [] };
    },
  }));
  const reservation = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", phoneNumber: null,
    referralCategory: "general", visitDate: "2027-01-15", visitTime: "09:30",
  };

  const result = await repository.create(
    reservation,
    "clinic-1",
    { role: "clinic", accountId: "account-1" },
    "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1",
  );

  assert.equal(result, existing);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /pg_advisory_xact_lock/i);
  assert.match(calls[1].sql, /idempotency_key = \$2/i);
});

test("reservation retry with a reused key and different payload is rejected before slot reservation", async () => {
  const calls = [];
  const existing = {
    patient_name: "Synthetic Patient", birth_date: "1980-01-02", phone_number: null,
    referral_category: "general", visit_date: "2027-01-15", visit_time: "09:30",
  };
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      if (/FROM reservations WHERE clinic_id = \$1 AND idempotency_key = \$2/.test(sql)) return { rows: [existing] };
      return { rows: [] };
    },
  }));

  await assert.rejects(
    repository.create({
      patientName: "Different Patient", birthDate: "1980-01-02", referralCategory: "general",
      visitDate: "2027-01-15", visitTime: "09:30",
    }, "clinic-1", {}, "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1"),
    (error) => error.status === 409 && error.code === "IDEMPOTENCY_KEY_REUSED",
  );
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /idempotency_key = \$2/i);
});

test("new reservation persists its idempotency key", async () => {
  const calls = [];
  const created = { id: "reservation-2", status: "confirmed" };
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      if (/RETURNING reserved_count/i.test(sql)) return { rows: [{ reserved_count: 1 }] };
      if (/INSERT INTO reservations/.test(sql)) return { rows: [created] };
      return { rows: [] };
    },
  }));

  const result = await repository.create({
    patientName: "Synthetic Patient", birthDate: "1980-01-02", phoneNumber: null,
    referralCategory: "general", visitDate: "2027-01-15", visitTime: "09:30",
  }, "clinic-1", {}, "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1");

  assert.equal(result, created);
  const insert = calls.find(({ sql }) => /INSERT INTO reservations/.test(sql));
  assert.match(insert.sql, /idempotency_key/i);
  assert.equal(insert.parameters.at(-1), "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1");
});
