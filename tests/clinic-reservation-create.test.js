const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createClinicReservationHandler,
} = require("../src/web/create-clinic-reservation-handler");

test("clinic reservation API creates the reservation for the session clinic", async () => {
  const session = { role: "clinic", clinicId: "clinic-1" };
  const received = [];
  const created = { id: "reservation-1", clinicId: "clinic-1" };
  const handler = createClinicReservationHandler({
    repository: {
      async create(...args) {
        received.push(args);
        return created;
      },
    },
  });

  const response = await handler({
    session,
    body: { patientName: "Yamada Hanako", birthDate: "1980-01-02" },
  });

  assert.deepEqual(response, { status: 201, body: { reservation: created } });
  assert.deepEqual(received, [[
    { patientName: "Yamada Hanako", birthDate: "1980-01-02" },
    "clinic-1",
  ]]);
});

test("clinic reservation API rejects a non-clinic session before creating", async () => {
  let called = false;
  const handler = createClinicReservationHandler({
    repository: { async create() { called = true; } },
  });

  await assert.rejects(
    handler({ session: { role: "hospital_staff", clinicId: "clinic-1" }, body: {} }),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
  assert.equal(called, false);
});
