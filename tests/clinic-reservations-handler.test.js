const assert = require("node:assert/strict");
const test = require("node:test");

const { createClinicReservationsHandler } = require("../src/web/create-clinic-reservations-handler");

test("clinic reservation API lists only with the session clinic ID", async () => {
  const calls = [];
  const reservations = [{ id: "reservation-1", clinicId: "clinic-1" }];
  const handler = createClinicReservationsHandler({
    repository: {
      async list(...args) { calls.push(["list", ...args]); return reservations; },
      async create(...args) { calls.push(["create", ...args]); },
    },
  });

  const response = await handler({
    method: "GET",
    session: { role: "clinic", clinicId: "clinic-1" },
    clinicId: "clinic-2",
    query: { limit: "20", offset: "40" },
  });

  assert.deepEqual(response, { status: 200, body: { reservations } });
  assert.deepEqual(calls, [["list", "clinic-1", { limit: 20, offset: 40 }]]);
});

test("clinic reservation API creates a reservation for the session clinic", async () => {
  const calls = [];
  const reservation = { id: "reservation-1", clinicId: "clinic-1" };
  const body = { patientName: "Synthetic Patient", birthDate: "1980-01-02", clinicId: "clinic-2" };
  const handler = createClinicReservationsHandler({
    repository: {
      async list() { return []; },
      async create(...args) { calls.push(args); return reservation; },
    },
  });

  const response = await handler({
    method: "POST",
    session: { role: "clinic", clinicId: "clinic-1" },
    clinicId: "clinic-2",
    body,
  });

  assert.deepEqual(response, { status: 201, body: { reservation } });
  assert.deepEqual(calls, [[{ patientName: body.patientName, birthDate: body.birthDate }, "clinic-1"]]);
});

test("clinic reservation API rejects oversized or invalid list pagination before database access", async () => {
  let called = false;
  const handler = createClinicReservationsHandler({
    repository: { async list() { called = true; return []; } },
  });

  await assert.rejects(
    handler({ method: "GET", session: { role: "clinic", clinicId: "clinic-1" }, query: { limit: "101" } }),
    (error) => error.status === 400 && error.code === "INVALID_QUERY_PARAMETER",
  );
  assert.equal(called, false);
});

test("clinic reservation API rejects non-clinic sessions before database access", async () => {
  let called = false;
  const handler = createClinicReservationsHandler({
    repository: {
      async list() { called = true; return []; },
      async create() { called = true; },
    },
  });

  await assert.rejects(
    handler({ method: "GET", session: { role: "hospital_staff" } }),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
  assert.equal(called, false);
});

test("clinic reservation API rejects unsupported methods", async () => {
  const handler = createClinicReservationsHandler({ repository: {} });

  await assert.rejects(
    handler({ method: "DELETE", session: { role: "clinic", clinicId: "clinic-1" } }),
    (error) => error.status === 405 && error.code === "METHOD_NOT_ALLOWED",
  );
});
