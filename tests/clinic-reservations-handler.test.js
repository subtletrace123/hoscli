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
    session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" },
    clinicId: "clinic-2",
    query: { limit: "20", offset: "40" },
  });

  assert.deepEqual(response, { status: 200, body: { reservations } });
  assert.deepEqual(calls, [["list", "clinic-1", { limit: 20, offset: 40 }]]);
});

test("clinic reservation API rejects dates outside the booking window", async (t) => {
  const now = () => new Date("2027-01-01T12:00:00.000Z");
  const valid = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
    visitDate: "2027-01-02", visitTime: "09:30",
  };
  const cases = [
    ["past date", { ...valid, visitDate: "2026-12-31" }],
    ["same-day booking", { ...valid, visitDate: "2027-01-01" }],
    ["more than 30 days ahead", { ...valid, visitDate: "2027-02-01" }],
    ["same JST day after UTC midnight", valid, () => new Date("2027-01-01T15:30:00.000Z")],
  ];

  for (const [name, body, caseNow = now] of cases) await t.test(name, async () => {
    let called = false;
    const handler = createClinicReservationsHandler({
      now: caseNow,
      repository: { async create() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "POST", session: { role: "clinic", clinicId: "clinic-1" }, body }),
      (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
    );
    assert.equal(called, false);
  });
});

test("clinic reservation API accepts dates and times selected from hospital-configured slots", async (t) => {
  const validBase = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", visitTime: "09:30",
  };
  const cases = [
    ["general category Saturday 11:30", { ...validBase, referralCategory: "胃", visitDate: "2027-01-02", visitTime: "11:30" }],
    ["general category Tuesday 09:30", { ...validBase, referralCategory: "大腸", visitDate: "2027-01-05" }],
    ["breast category Tuesday 09:30", { ...validBase, referralCategory: "乳腺", visitDate: "2027-01-05" }],
    ["Sunday slot", { ...validBase, referralCategory: "胃", visitDate: "2027-01-03" }],
    ["custom Tuesday 11:30 slot", { ...validBase, referralCategory: "大腸", visitDate: "2027-01-05", visitTime: "11:30" }],
    ["category-specific Wednesday slot", { ...validBase, referralCategory: "乳腺", visitDate: "2027-01-06", visitTime: "11:30" }],
    ["30 days ahead", { ...validBase, referralCategory: "胃", visitDate: "2027-02-01" }, "2027-01-02T12:00:00.000Z"],
  ];

  for (const [name, body, currentTime = "2027-01-01T12:00:00.000Z"] of cases) await t.test(name, async () => {
    let called = false;
    const handler = createClinicReservationsHandler({
      now: () => new Date(currentTime),
      repository: { async create() { called = true; return {}; } },
    });
    const response = await handler({
      method: "POST", headers: { "idempotency-key": "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1" }, session: { role: "clinic", clinicId: "clinic-1" }, body,
    });
    assert.equal(response.status, 201);
    assert.equal(called, true);
  });
});

test("clinic reservation API rejects next-day bookings after the 21:30 JST cutoff", async (t) => {
  const body = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
    visitDate: "2027-01-02", visitTime: "09:30",
  };
  const cases = [
    ["one second after cutoff", "2027-01-01T12:30:01.000Z"],
    ["later that evening", "2027-01-01T14:00:00.000Z"],
  ];

  for (const [name, currentTime] of cases) await t.test(name, async () => {
    let called = false;
    const handler = createClinicReservationsHandler({
      now: () => new Date(currentTime),
      repository: { async create() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "POST", session: { role: "clinic", clinicId: "clinic-1" }, body }),
      (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
    );
    assert.equal(called, false);
  });
});

test("clinic reservation API accepts next-day bookings through 21:30 JST", async (t) => {
  const body = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
    visitDate: "2027-01-02", visitTime: "09:30",
  };
  const cases = [
    ["before normal cutoff", "2027-01-01T11:59:00.000Z"],
    ["at normal cutoff", "2027-01-01T12:00:00.000Z"],
    ["at grace-period cutoff", "2027-01-01T12:30:00.000Z"],
  ];

  for (const [name, currentTime] of cases) await t.test(name, async () => {
    const handler = createClinicReservationsHandler({
      now: () => new Date(currentTime),
      repository: { async create() { return {}; } },
    });
    const response = await handler({
      method: "POST", headers: { "idempotency-key": "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1" }, session: { role: "clinic", clinicId: "clinic-1" }, body,
    });
    assert.equal(response.status, 201);
  });
});

test("clinic reservation API does not apply the next-day cutoff to later dates", async () => {
  const handler = createClinicReservationsHandler({
    now: () => new Date("2027-01-01T12:31:00.000Z"),
    repository: { async create() { return {}; } },
  });
  const response = await handler({
    method: "POST",
    headers: { "idempotency-key": "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1" },
    session: { role: "clinic", clinicId: "clinic-1" },
    body: {
      patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
      visitDate: "2027-01-04", visitTime: "09:30",
    },
  });
  assert.equal(response.status, 201);
});

test("clinic reservation API accepts a public holiday when a hospital slot exists", async () => {
  let called = false;
  const handler = createClinicReservationsHandler({
    now: () => new Date("2027-01-01T12:00:00.000Z"),
    repository: { async create() { called = true; } },
  });

  const response = await handler({
      method: "POST",
      headers: { "idempotency-key": "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1" },
      session: { role: "clinic", clinicId: "clinic-1" },
      body: {
        patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
        visitDate: "2027-01-11", visitTime: "09:30",
      },
    });
  assert.equal(response.status, 201);
  assert.equal(called, true);
});

test("clinic reservation API rejects a hospital closure before repository access", async () => {
  const checkedDates = [];
  let reservationCreated = false;
  const handler = createClinicReservationsHandler({
    now: () => new Date("2027-01-01T12:00:00.000Z"),
    calendarRepository: {
      async isHospitalClosed(date) { checkedDates.push(date); return true; },
    },
    repository: { async create() { reservationCreated = true; } },
  });

  await assert.rejects(
    handler({
      method: "POST",
      session: { role: "clinic", clinicId: "clinic-1" },
      body: {
        patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
        visitDate: "2027-01-04", visitTime: "09:30",
      },
    }),
    (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
  );
  assert.deepEqual(checkedDates, ["2027-01-04"]);
  assert.equal(reservationCreated, false);
});

test("clinic reservation API creates a reservation for the session clinic", async () => {
  const calls = [];
  const reservation = { id: "reservation-1", clinicId: "clinic-1" };
  const body = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
    visitDate: "2027-01-15", visitTime: "09:30", clinicId: "clinic-2",
  };
  const handler = createClinicReservationsHandler({
    now: () => new Date("2027-01-01T12:00:00.000Z"),
    repository: {
      async list() { return []; },
      async create(...args) { calls.push(args); return reservation; },
    },
  });

  const response = await handler({
    method: "POST",
    session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" },
    headers: { "idempotency-key": "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1" },
    clinicId: "clinic-2",
    body,
  });

  assert.deepEqual(response, { status: 201, body: { reservation } });
  assert.deepEqual(calls, [[{
    patientName: body.patientName, birthDate: body.birthDate, referralCategory: body.referralCategory,
    visitDate: body.visitDate, visitTime: body.visitTime,
  }, "clinic-1", { role: "clinic", accountId: "account-1" }, "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1"]]);
});

test("clinic reservation API requires a UUID idempotency key for creates", async (t) => {
  const body = {
    patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "\u5927\u8178",
    visitDate: "2027-01-05", visitTime: "09:30",
  };
  for (const [name, key] of [["missing", undefined], ["malformed", "retry-1"]]) await t.test(name, async () => {
    let called = false;
    const handler = createClinicReservationsHandler({
      now: () => new Date("2027-01-01T12:00:00.000Z"),
      repository: { async create() { called = true; } },
    });
    await assert.rejects(
      handler({
        method: "POST", session: { role: "clinic", clinicId: "clinic-1" },
        headers: key === undefined ? {} : { "idempotency-key": key }, body,
      }),
      (error) => error.status === 400 && error.code === "INVALID_IDEMPOTENCY_KEY",
    );
    assert.equal(called, false);
  });
});

test("clinic reservation API rejects missing or malformed reservation fields before database access", async (t) => {
  const valid = { patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃", visitDate: "2027-01-15", visitTime: "09:30" };
  const cases = [
    ["missing name", { ...valid, patientName: " " }],
    ["impossible birth date", { ...valid, birthDate: "1980-02-30" }],
    ["unknown category", { ...valid, referralCategory: "unknown" }],
    ["impossible visit date", { ...valid, visitDate: "2027-02-30" }],
    ["invalid time range", { ...valid, visitTime: "24:00" }],
    ["phone must be text when supplied", { ...valid, phoneNumber: 123 }],
    ["time must use a two digit hour", { ...valid, visitTime: "9:30" }],
    ["phone cannot be an object", { ...valid, phoneNumber: {} }],
  ];
  for (const [name, body] of cases) await t.test(name, async () => {
    let called = false;
    const handler = createClinicReservationsHandler({ repository: { async create() { called = true; } } });
    await assert.rejects(
      handler({ method: "POST", session: { role: "clinic", clinicId: "clinic-1" }, body }),
      (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
    );
    assert.equal(called, false);
  });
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

test("clinic reservation API fetches an item only through the session clinic", async () => {
  const calls = [];
  const reservationId = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";
  const reservation = { id: reservationId, clinicId: "clinic-1" };
  const handler = createClinicReservationsHandler({
    repository: {
      async findById(...args) { calls.push(args); return reservation; },
    },
  });

  const response = await handler({
    method: "GET",
    reservationId,
    session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" },
  });

  assert.deepEqual(response, { status: 200, body: { reservation } });
  assert.deepEqual(calls, [[reservationId, "clinic-1"]]);
});

test("clinic reservation API hides another clinic's item as not found", async () => {
  const handler = createClinicReservationsHandler({
    repository: {
      async findById(...args) { assert.deepEqual(args, ["7e4491ae-29f3-4ca2-bba8-0d723cad40c8", "clinic-1"]); return null; },
    },
  });

  await assert.rejects(
    handler({
      method: "GET",
      reservationId: "7e4491ae-29f3-4ca2-bba8-0d723cad40c8",
      session: { role: "clinic", clinicId: "clinic-1" },
    }),
    (error) => error.status === 404 && error.code === "NOT_FOUND",
  );
});

test("clinic reservation API queries canonical PostgreSQL UUIDs without assuming a UUID version", async () => {
  let queried = false;
  const reservationId = "00000000-0000-0000-0000-000000000000";
  const handler = createClinicReservationsHandler({
    repository: {
      async findById(id, clinicId) {
        queried = id === reservationId && clinicId === "clinic-1";
        return null;
      },
    },
  });

  await assert.rejects(
    handler({ method: "GET", reservationId, session: { role: "clinic", clinicId: "clinic-1" } }),
    (error) => error.status === 404,
  );
  assert.equal(queried, true);
});

test("clinic reservation API patches only status and uses the session clinic", async () => {
  const reservationId = "2b79e8c1-36b6-4612-903d-b1c9f5f4c014";
  const calls = [];
  const handler = createClinicReservationsHandler({
    repository: {
      async findById(...args) { calls.push(["find", ...args]); return { id: reservationId, clinicId: "clinic-1" }; },
      async update(...args) { calls.push(["update", ...args]); return { id: reservationId, clinicId: "clinic-1", status: "cancelled" }; },
    },
  });

  const response = await handler({
    method: "PATCH",
    reservationId,
    session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" },
    body: { status: "cancelled", clinicId: "clinic-2", patientName: "forged" },
  });

  assert.deepEqual(response, { status: 200, body: { reservation: { id: reservationId, clinicId: "clinic-1", status: "cancelled" } } });
  assert.deepEqual(calls, [
    ["find", reservationId, "clinic-1"],
    ["update", reservationId, { status: "cancelled" }, "clinic-1", { role: "clinic", accountId: "account-1" }],
  ]);
});

test("clinic reservation API reschedules a confirmed reservation in its own clinic", async () => {
  const reservationId = "2b79e8c1-36b6-4612-903d-b1c9f5f4c014";
  const calls = [];
  const updated = { id: reservationId, clinic_id: "clinic-1", visit_date: "2027-01-05", visit_time: "11:30" };
  const handler = createClinicReservationsHandler({
    now: () => new Date("2027-01-01T12:00:00.000Z"),
    calendarRepository: { async isHospitalClosed() { return false; } },
    repository: {
      async findById(...args) {
        calls.push(["find", ...args]);
        return { id: reservationId, clinic_id: "clinic-1", referral_category: "大腸", status: "confirmed" };
      },
      async rescheduleForClinic(...args) { calls.push(["reschedule", ...args]); return updated; },
    },
  });

  const response = await handler({
    method: "PATCH",
    reservationId,
    session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" },
    body: { visitDate: "2027-01-05", visitTime: "11:30" },
  });

  assert.deepEqual(response, { status: 200, body: { reservation: updated } });
  assert.deepEqual(calls, [
    ["find", reservationId, "clinic-1"],
    ["reschedule", reservationId, { visitDate: "2027-01-05", visitTime: "11:30" }, "clinic-1", { role: "clinic", accountId: "account-1" }],
  ]);
});

test("clinic reservation API rejects reschedule fields outside the allowed date and time", async () => {
  let called = false;
  const handler = createClinicReservationsHandler({
    repository: {
      async findById() { called = true; return { referral_category: "大腸", status: "confirmed" }; },
      async rescheduleForClinic() { called = true; },
    },
  });

  await assert.rejects(
    handler({
      method: "PATCH",
      reservationId: "2b79e8c1-36b6-4612-903d-b1c9f5f4c014",
      session: { role: "clinic", clinicId: "clinic-1" },
      body: { visitDate: "2027-01-05", visitTime: "11:30", clinicId: "clinic-2" },
    }),
    (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
  );
  assert.equal(called, false);
});

test("clinic reservation API rejects rescheduling a cancelled reservation", async () => {
  let changed = false;
  const handler = createClinicReservationsHandler({
    repository: {
      async findById() { return { referral_category: "大腸", status: "cancelled" }; },
      async rescheduleForClinic() { changed = true; },
    },
  });

  await assert.rejects(
    handler({
      method: "PATCH",
      reservationId: "2b79e8c1-36b6-4612-903d-b1c9f5f4c014",
      session: { role: "clinic", clinicId: "clinic-1" },
      body: { visitDate: "2027-01-05", visitTime: "11:30" },
    }),
    (error) => error.status === 409 && error.code === "RESERVATION_NOT_RESCHEDULABLE",
  );
  assert.equal(changed, false);
});

test("clinic reservation API rejects rescheduling into a hospital closure", async () => {
  let changed = false;
  const handler = createClinicReservationsHandler({
    now: () => new Date("2027-01-01T12:00:00.000Z"),
    calendarRepository: { async isHospitalClosed() { return true; } },
    repository: {
      async findById() { return { referral_category: "大腸", status: "confirmed" }; },
      async rescheduleForClinic() { changed = true; },
    },
  });

  await assert.rejects(
    handler({
      method: "PATCH",
      reservationId: "2b79e8c1-36b6-4612-903d-b1c9f5f4c014",
      session: { role: "clinic", clinicId: "clinic-1" },
      body: { visitDate: "2027-01-05", visitTime: "11:30" },
    }),
    (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
  );
  assert.equal(changed, false);
});

test("clinic reservation API rejects invalid status before repository access", async () => {
  let called = false;
  const handler = createClinicReservationsHandler({
    repository: { async findById() { called = true; return null; } },
  });

  await assert.rejects(
    handler({
      method: "PATCH",
      reservationId: "fbded214-cd42-45f7-95b1-0fb11b4d82af",
      session: { role: "clinic", clinicId: "clinic-1" },
      body: { status: "deleted" },
    }),
    (error) => error.status === 400 && error.code === "INVALID_RESERVATION_STATUS",
  );
  assert.equal(called, false);
});

test("clinic reservation API does not update an item hidden by clinic scope", async () => {
  let updateCalled = false;
  const reservationId = "a28d2b5d-6ccd-413b-a5a7-d083667e4716";
  const handler = createClinicReservationsHandler({
    repository: {
      async findById() { return null; },
      async update() { updateCalled = true; },
    },
  });

  await assert.rejects(
    handler({
      method: "PATCH",
      reservationId,
      session: { role: "clinic", clinicId: "clinic-1" },
      body: { status: "cancelled" },
    }),
    (error) => error.status === 404 && error.code === "NOT_FOUND",
  );
  assert.equal(updateCalled, false);
});
