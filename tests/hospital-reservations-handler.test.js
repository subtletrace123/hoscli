const assert = require("node:assert/strict");
const test = require("node:test");

const { createHospitalReservationsHandler } = require("../src/web/create-hospital-reservations-handler");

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
