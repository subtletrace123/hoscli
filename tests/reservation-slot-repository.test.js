const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");
const {
  createSqlReservationSlotRepository,
  reserveSlot,
  releaseSlot,
} = require("../src/data/create-sql-reservation-slot-repository");

function mockPool(query) {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      return query(sql, parameters);
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  return { calls, pool: { async connect() { return client; }, async query(sql, parameters = []) { calls.push({ sql, parameters }); return query(sql, parameters); } } };
}

test("clinic sees only open reservation slots with remaining capacity", async () => {
  const slot = { visit_date: "2027-01-06", visit_time: "11:30:00", referral_category: "大腸", capacity: 3, reserved_count: 1, remaining_capacity: 2 };
  const { calls, pool } = mockPool(async () => ({ rows: [slot] }));
  const repository = createSqlReservationSlotRepository(pool);

  const result = await repository.listAvailableSlotsForClinic("2027-01-06");

  assert.deepEqual(result, [slot]);
  assert.match(calls[0].sql, /capacity > reserved_count/i);
  assert.deepEqual(calls[0].parameters, ["2027-01-06"]);
});

test("hospital slot configuration preserves bookings and rejects a smaller positive capacity", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT reserved_count FROM reservation_slots/i.test(sql)) return { rows: [{ reserved_count: 2 }] };
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlReservationSlotRepository({ async connect() { return client; } });

  await assert.rejects(
    repository.setSlotForHospital({ visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 1 }, { accountId: "staff-1" }),
    (error) => error.status === 409 && error.code === "SLOT_CAPACITY_BELOW_BOOKED",
  );
  assert.equal(calls.some(({ sql }) => /INSERT INTO reservation_slots|UPDATE reservation_slots/i.test(sql)), false);
});

test("hospital slot configuration inserts without client controlled reserved counts", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT reserved_count FROM reservation_slots/i.test(sql)) return { rows: [] };
      if (/COUNT\(\*\)::int AS reserved_count/i.test(sql)) return { rows: [{ reserved_count: 0 }] };
      if (/INSERT INTO reservation_slots/i.test(sql)) return { rows: [{ visit_date: "2027-01-06", capacity: 3, reserved_count: 0 }] };
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlReservationSlotRepository({ async connect() { return client; } });

  const result = await repository.setSlotForHospital(
    { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 3 },
    { role: "hospital_staff", accountId: "staff-1" },
  );

  assert.deepEqual(result, { visit_date: "2027-01-06", capacity: 3, reserved_count: 0 });
  assert.deepEqual(calls[1].parameters, ["hospital_staff"]);
  const insert = calls.find(({ sql }) => /INSERT INTO reservation_slots/i.test(sql));
  assert.equal(insert.parameters[4], 0);
  assert.equal(insert.parameters[5], "staff-1");
});

test("reservation slot claims are atomic and fail when full or closed", async (t) => {
  for (const [name, rows] of [["available", [{}]], ["full", []], ["unconfigured", []]]) await t.test(name, async () => {
    const calls = [];
    const client = {
      async query(sql, parameters = []) { calls.push({ sql, parameters }); return { rows }; },
    };
    if (name === "available") {
      await reserveSlot(client, { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸" });
    } else {
      await assert.rejects(
        reserveSlot(client, { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸" }),
        (error) => error.status === 409 && error.code === "RESERVATION_SLOT_UNAVAILABLE",
      );
    }
    assert.match(calls[0].sql, /reserved_count = reserved_count \+ 1[\s\S]*capacity > reserved_count/i);
  });
});

test("released reservations decrement the matching slot counter", async () => {
  const calls = [];
  const client = { async query(sql, parameters = []) { calls.push({ sql, parameters }); return { rows: [{}] }; } };
  await releaseSlot(client, { visit_date: "2027-01-06", visit_time: "11:30:00", referral_category: "大腸" });
  assert.match(calls[0].sql, /reserved_count = reserved_count - 1/i);
  assert.deepEqual(calls[0].parameters, ["2027-01-06", "11:30:00", "大腸"]);
});

test("reservation slot migration protects capacity, clinic reads, and hospital configuration", async () => {
  const migration = await readFile("migrations/0012_reservation_slot_capacity.sql", "utf8");

  assert.match(migration, /PRIMARY KEY \(visit_date, visit_time, referral_category\)/i);
  assert.match(migration, /CHECK \(capacity = 0 OR capacity >= reserved_count\)/i);
  assert.match(migration, /ALTER TABLE reservation_slots ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /ALTER TABLE reservation_slots FORCE ROW LEVEL SECURITY/i);
  assert.match(migration, /CREATE POLICY reservation_slots_read[\s\S]*FOR SELECT TO hoscli_app[\s\S]*USING \(true\)/i);
  assert.match(migration, /CREATE POLICY reservation_slots_configure[\s\S]*FOR INSERT TO hoscli_app[\s\S]*app\.actor_role.*hospital_staff/i);
  assert.match(migration, /CREATE TRIGGER reservation_slots_configuration_guard[\s\S]*BEFORE UPDATE ON reservation_slots/i);
});
