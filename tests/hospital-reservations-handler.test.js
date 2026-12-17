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
