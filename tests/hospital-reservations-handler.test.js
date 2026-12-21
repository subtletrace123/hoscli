const assert = require("node:assert/strict");
const test = require("node:test");

const { createHospitalReservationsHandler } = require("../src/web/create-hospital-reservations-handler");
const RESERVATION_ID = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";

test("hospital staff can list reservations across clinics with bounded pagination", async () => {
  const calls = [];
  const reservations = [{ id: "reservation-1", clinicId: "clinic-1" }];
  const handler = createHospitalReservationsHandler({
    repository: { async listForHospital(...args) { calls.push(args); return reservations; } },
  });

  const response = await handler({
    method: "GET",
    session: { accountId: "staff-1", role: "hospital_staff" },
    query: { limit: "20", offset: "40", clinicId: "clinic-2" },
  });

  assert.deepEqual(response, { status: 200, body: { reservations } });
  assert.deepEqual(calls, [[{ limit: 20, offset: 40 }]]);
});

test("hospital reservation list validates and forwards date, category, status, and pagination filters", async () => {
  const calls = [];
  const handler = createHospitalReservationsHandler({
    repository: { async listForHospital(...args) { calls.push(args); return []; } },
  });

  await handler({
    method: "GET",
    session: { accountId: "staff-1", role: "hospital_staff" },
    query: { date: "2027-06-14", category: "大腸", status: "confirmed", limit: "20", offset: "40" },
  });

  assert.deepEqual(calls, [[{
    limit: 20, offset: 40, visitDate: "2027-06-14", referralCategory: "大腸", status: "confirmed",
  }]]);
});

test("hospital reservation list rejects malformed filters before repository access", async (t) => {
  for (const [name, query] of [
    ["date", { date: "2027-02-30" }],
    ["category", { category: "unknown" }],
    ["status", { status: "pending" }],
  ]) await t.test(name, async () => {
    let called = false;
    const handler = createHospitalReservationsHandler({
      repository: { async listForHospital() { called = true; return []; } },
    });
    await assert.rejects(
      handler({ method: "GET", session: { accountId: "staff-1", role: "hospital_staff" }, query }),
      (error) => error.status === 400 && error.code === "INVALID_QUERY_PARAMETER",
    );
    assert.equal(called, false);
  });
});

test("only hospital staff can list cross-clinic reservations", async (t) => {
  for (const role of ["clinic", "admin"]) await t.test(role, async () => {
    let called = false;
    const handler = createHospitalReservationsHandler({
      repository: { async listForHospital() { called = true; return []; } },
    });
    await assert.rejects(
      handler({ method: "GET", session: { accountId: "account-1", role } }),
      (error) => error.status === 403 && error.code === "FORBIDDEN",
    );
    assert.equal(called, false);
  });

  await t.test("unauthenticated", async () => {
    const handler = createHospitalReservationsHandler({
      repository: { async listForHospital() { throw new Error("repository must not be called"); } },
    });
    await assert.rejects(
      handler({ method: "GET", session: null }),
      (error) => error.status === 401 && error.code === "UNAUTHENTICATED",
    );
  });
});

test("hospital reservation list rejects invalid pagination", async () => {
  let called = false;
  const handler = createHospitalReservationsHandler({
    repository: { async listForHospital() { called = true; return []; } },
  });
  await assert.rejects(
    handler({ method: "GET", session: { accountId: "staff-1", role: "hospital_staff" }, query: { limit: "0" } }),
    (error) => error.status === 400 && error.code === "INVALID_QUERY_PARAMETER",
  );
  assert.equal(called, false);
});

test("hospital staff can cancel a reservation and the authenticated account is recorded", async () => {
  const calls = [];
  const reservation = { id: RESERVATION_ID, status: "cancelled" };
  const handler = createHospitalReservationsHandler({
    repository: {
      async cancelForHospital(...args) { calls.push(args); return reservation; },
    },
  });

  const response = await handler({
    method: "PATCH",
    reservationId: RESERVATION_ID,
    session: { accountId: "staff-1", role: "hospital_staff" },
    body: { status: "cancelled" },
  });

  assert.deepEqual(response, { status: 200, body: { reservation } });
  assert.deepEqual(calls, [[RESERVATION_ID, { role: "hospital_staff", accountId: "staff-1" }]]);
});

test("hospital cancellation rejects other roles before repository access", async (t) => {
  for (const role of ["clinic", "admin"]) await t.test(role, async () => {
    let called = false;
    const handler = createHospitalReservationsHandler({
      repository: { async cancelForHospital() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "PATCH", reservationId: RESERVATION_ID, session: { accountId: "other-1", role }, body: { status: "cancelled" } }),
      (error) => error.status === 403 && error.code === "FORBIDDEN",
    );
    assert.equal(called, false);
  });
});

test("hospital cancellation validates reservation ID and permits only cancelled status", async (t) => {
  for (const [name, request, expectedStatus] of [
    ["malformed ID", { reservationId: "not-an-id", body: { status: "cancelled" } }, 404],
    ["unsupported status", { reservationId: RESERVATION_ID, body: { status: "confirmed" } }, 400],
    ["extra cancellation field", { reservationId: RESERVATION_ID, body: { status: "cancelled", patientName: "changed" } }, 400],
    ["other method", { method: "DELETE", reservationId: RESERVATION_ID, body: { status: "cancelled" } }, 405],
  ]) await t.test(name, async () => {
    let called = false;
    const handler = createHospitalReservationsHandler({
      repository: { async cancelForHospital() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "PATCH", session: { accountId: "staff-1", role: "hospital_staff" }, ...request }),
      (error) => error.status === expectedStatus,
    );
    assert.equal(called, false);
  });
});

test("hospital cancellation reports a missing reservation without changing data", async () => {
  const handler = createHospitalReservationsHandler({
    repository: { async cancelForHospital() { return null; } },
  });
  await assert.rejects(
    handler({ method: "PATCH", reservationId: RESERVATION_ID, session: { accountId: "staff-1", role: "hospital_staff" }, body: { status: "cancelled" } }),
    (error) => error.status === 404 && error.code === "NOT_FOUND",
  );
});

test("hospital staff reschedules a confirmed reservation and records only requested times", async () => {
  const calls = [];
  const previous = {
    id: RESERVATION_ID,
    status: "confirmed",
    patient_name: "Synthetic Patient",
    birth_date: "1980-01-02",
    referral_category: "大腸",
    visit_date: "2027-01-02",
    visit_time: "09:30",
  };
  const updated = { ...previous, visit_date: "2027-01-05", visit_time: "09:30" };
  const handler = createHospitalReservationsHandler({
    repository: {
      async findForHospital(...args) { calls.push(["find", ...args]); return previous; },
      async rescheduleForHospital(...args) { calls.push(["reschedule", ...args]); return updated; },
    },
    calendarRepository: { async isHospitalClosed() { return false; } },
    now: () => new Date("2027-01-01T03:00:00.000Z"),
  });

  const response = await handler({
    method: "PATCH",
    reservationId: RESERVATION_ID,
    session: { accountId: "staff-1", role: "hospital_staff" },
    body: { visitDate: "2027-01-05", visitTime: "09:30" },
  });

  assert.deepEqual(response, { status: 200, body: { reservation: updated } });
  assert.deepEqual(calls, [
    ["find", RESERVATION_ID],
    ["reschedule", RESERVATION_ID, { visitDate: "2027-01-05", visitTime: "09:30" }, { role: "hospital_staff", accountId: "staff-1" }],
  ]);
});

test("hospital rescheduling rejects unavailable dates, closed days, and cancelled reservations", async (t) => {
  for (const scenario of [
    { name: "date outside booking window", previous: { status: "confirmed", referral_category: "大腸", patient_name: "Patient", birth_date: "1980-01-02" }, closed: false, body: { visitDate: "2027-02-10", visitTime: "09:30" }, status: 400 },
    { name: "hospital closed", previous: { status: "confirmed", referral_category: "大腸", patient_name: "Patient", birth_date: "1980-01-02" }, closed: true, body: { visitDate: "2027-01-05", visitTime: "09:30" }, status: 400 },
    { name: "already cancelled", previous: { status: "cancelled", referral_category: "大腸", patient_name: "Patient", birth_date: "1980-01-02" }, closed: false, body: { visitDate: "2027-01-05", visitTime: "09:30" }, status: 409 },
    { name: "missing reservation", previous: null, closed: false, body: { visitDate: "2027-01-05", visitTime: "09:30" }, status: 404 },
  ]) await t.test(scenario.name, async () => {
    let updates = 0;
    const handler = createHospitalReservationsHandler({
      repository: {
        async findForHospital() { return scenario.previous; },
        async rescheduleForHospital() { updates += 1; return {}; },
      },
      calendarRepository: { async isHospitalClosed() { return scenario.closed; } },
      now: () => new Date("2027-01-01T03:00:00.000Z"),
    });
    await assert.rejects(
      handler({ method: "PATCH", reservationId: RESERVATION_ID, session: { accountId: "staff-1", role: "hospital_staff" }, body: scenario.body }),
      (error) => error.status === scenario.status,
    );
    assert.equal(updates, 0);
  });
});

test("hospital rescheduling rejects fields beyond the new date and time", async () => {
  let called = false;
  const handler = createHospitalReservationsHandler({
    repository: {
        async findForHospital() { return { status: "confirmed", referral_category: "大腸", patient_name: "Patient", birth_date: "1980-01-02" }; },
      async rescheduleForHospital() { called = true; },
    },
    now: () => new Date("2027-01-01T03:00:00.000Z"),
  });
  await assert.rejects(
    handler({
      method: "PATCH", reservationId: RESERVATION_ID,
      session: { accountId: "staff-1", role: "hospital_staff" },
      body: { visitDate: "2027-01-05", visitTime: "09:30", patientName: "changed" },
    }),
    (error) => error.status === 400,
  );
  assert.equal(called, false);
});
