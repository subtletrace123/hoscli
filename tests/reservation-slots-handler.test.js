const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createHospitalReservationSlotsHandler,
  createClinicReservationSlotsHandler,
} = require("../src/web/create-reservation-slots-handlers");

test("hospital staff sets capacity for a date, time, and referral category", async () => {
  const calls = [];
  const slot = { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 3, reservedCount: 0 };
  const handler = createHospitalReservationSlotsHandler({
    repository: { async setSlotForHospital(...args) { calls.push(args); return slot; } },
  });

  const response = await handler({
    method: "PUT",
    session: { role: "hospital_staff", accountId: "staff-1" },
    body: { visitDate: slot.visitDate, visitTime: slot.visitTime, referralCategory: slot.referralCategory, capacity: 3 },
  });

  assert.deepEqual(response, { status: 200, body: { slot } });
  assert.deepEqual(calls, [[
    { visitDate: slot.visitDate, visitTime: slot.visitTime, referralCategory: slot.referralCategory, capacity: 3 },
    { role: "hospital_staff", accountId: "staff-1" },
  ]]);
});

test("hospital staff can close a slot by setting capacity to zero", async () => {
  let received;
  const handler = createHospitalReservationSlotsHandler({
    repository: { async setSlotForHospital(slot) { received = slot; return slot; } },
  });
  await handler({
    method: "PUT", session: { role: "hospital_staff", accountId: "staff-1" },
    body: { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 0 },
  });
  assert.equal(received.capacity, 0);
});

test("only hospital staff can configure slots and invalid settings are rejected", async (t) => {
  for (const role of ["clinic", "admin"]) await t.test(role, async () => {
    let called = false;
    const handler = createHospitalReservationSlotsHandler({
      repository: { async setSlotForHospital() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "PUT", session: { role, accountId: "other-1" }, body: { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 3 } }),
      (error) => error.status === 403,
    );
    assert.equal(called, false);
  });

  for (const capacity of [-1, 1.5, "3", Number.MAX_SAFE_INTEGER + 1]) await t.test(`capacity ${capacity}`, async () => {
    let called = false;
    const handler = createHospitalReservationSlotsHandler({
      repository: { async setSlotForHospital() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "PUT", session: { role: "hospital_staff", accountId: "staff-1" }, body: { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity } }),
      (error) => error.status === 400,
    );
    assert.equal(called, false);
  });
});

test("clinic can list only open slots with remaining capacity", async () => {
  const calls = [];
  const slots = [{ visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", remainingCapacity: 2 }];
  const handler = createClinicReservationSlotsHandler({
    repository: { async listAvailableSlotsForClinic(...args) { calls.push(args); return slots; } },
  });

  const response = await handler({
    method: "GET",
    session: { role: "clinic", accountId: "clinic-account", clinicId: "clinic-1" },
    query: { date: "2027-01-06", clinicId: "clinic-2" },
  });

  assert.deepEqual(response, { status: 200, body: { slots } });
  assert.deepEqual(calls, [["2027-01-06"]]);
});

test("non-clinic sessions cannot query available reservation slots", async () => {
  let called = false;
  const handler = createClinicReservationSlotsHandler({
    repository: { async listAvailableSlotsForClinic() { called = true; return []; } },
  });
  await assert.rejects(
    handler({ method: "GET", session: { role: "hospital_staff" }, query: { date: "2027-01-06" } }),
    (error) => error.status === 403,
  );
  assert.equal(called, false);
});
