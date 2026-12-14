const assert = require("node:assert/strict");
const test = require("node:test");

const { createCalendarClosureHandler } = require("../src/web/create-calendar-closure-handler");

test("admin can list hospital calendar closures", async () => {
  const closures = [{ calendarDate: "2027-01-04", reason: "Hospital closed" }];
  const calls = [];
  const handler = createCalendarClosureHandler({
    repository: {
      async listHospitalClosures() { calls.push("list"); return closures; },
    },
  });

  const response = await handler({
    method: "GET",
    session: { accountId: "admin-1", role: "admin" },
  });

  assert.deepEqual(response, { status: 200, body: { closures } });
  assert.deepEqual(calls, ["list"]);
});

test("only admin can manage calendar closures", async (t) => {
  for (const role of ["clinic", "hospital_staff"]) await t.test(role, async () => {
    let repositoryCalled = false;
    const handler = createCalendarClosureHandler({
      repository: {
        async listHospitalClosures() { repositoryCalled = true; return []; },
        async addHospitalClosure() { repositoryCalled = true; },
      },
    });

    await assert.rejects(
      handler({
        method: "POST",
        session: { accountId: `${role}-1`, role },
        body: { calendarDate: "2027-01-04", reason: "Hospital closed" },
      }),
      (error) => error.status === 403 && error.code === "FORBIDDEN",
    );
    assert.equal(repositoryCalled, false);
  });
});

test("admin creates a closure with the authenticated account as the actor", async () => {
  const calls = [];
  const handler = createCalendarClosureHandler({
    repository: {
      async addHospitalClosure(...args) {
        calls.push(args);
        return { calendarDate: args[0], reason: args[1] };
      },
    },
    now: () => new Date("2027-01-01T12:00:00.000Z"),
  });

  const response = await handler({
    method: "POST",
    session: { accountId: "admin-1", role: "admin" },
    body: { calendarDate: "2027-01-04", reason: "Hospital closed" },
  });

  assert.deepEqual(response, {
    status: 201,
    body: { closure: { calendarDate: "2027-01-04", reason: "Hospital closed" } },
  });
  assert.deepEqual(calls, [["2027-01-04", "Hospital closed", { accountId: "admin-1", role: "admin" }, new Date("2027-01-01T12:00:00.000Z")]]);
});

test("admin cannot create a closure with an invalid date or empty reason", async (t) => {
  for (const [name, body] of [
    ["impossible date", { calendarDate: "2027-02-30", reason: "Hospital closed" }],
    ["empty reason", { calendarDate: "2027-01-04", reason: "  " }],
    ["long reason", { calendarDate: "2027-01-04", reason: "x".repeat(201) }],
  ]) await t.test(name, async () => {
    let called = false;
    const handler = createCalendarClosureHandler({
      repository: { async addHospitalClosure() { called = true; } },
    });
    await assert.rejects(
      handler({ method: "POST", session: { accountId: "admin-1", role: "admin" }, body }),
      (error) => error.status === 400 && error.code === "INVALID_CALENDAR_CLOSURE",
    );
    assert.equal(called, false);
  });
});

test("admin receives a conflict when the closure date already exists", async () => {
  let called = false;
  const handler = createCalendarClosureHandler({
    repository: {
      async addHospitalClosure() { called = true; return null; },
    },
  });

  await assert.rejects(
    handler({
      method: "POST",
      session: { accountId: "admin-1", role: "admin" },
      body: { calendarDate: "2027-01-04", reason: "Hospital closed" },
    }),
    (error) => error.status === 409 && error.code === "CALENDAR_CLOSURE_EXISTS",
  );
  assert.equal(called, true);
});

test("admin removes a closure and records the authenticated account as the actor", async () => {
  const calls = [];
  const handler = createCalendarClosureHandler({
    repository: {
      async removeHospitalClosure(...args) {
        calls.push(args);
        return { calendarDate: args[0], reason: "Hospital closed" };
      },
    },
    now: () => new Date("2027-01-01T12:00:00.000Z"),
  });

  const response = await handler({
    method: "DELETE",
    session: { accountId: "admin-1", role: "admin" },
    calendarDate: "2027-01-04",
  });

  assert.deepEqual(response, {
    status: 200,
    body: { closure: { calendarDate: "2027-01-04", reason: "Hospital closed" } },
  });
  assert.deepEqual(calls, [["2027-01-04", { accountId: "admin-1", role: "admin" }, new Date("2027-01-01T12:00:00.000Z")]]);
});

test("admin cannot remove an invalid or missing closure date", async (t) => {
  for (const calendarDate of ["2027-02-30", "2027-01-04"]) await t.test(String(calendarDate), async () => {
    let called = false;
    const handler = createCalendarClosureHandler({
      repository: {
        async removeHospitalClosure() { called = true; return null; },
      },
    });
    await assert.rejects(
      handler({
        method: "DELETE",
        session: { accountId: "admin-1", role: "admin" },
        calendarDate,
      }),
      (error) => error.status === (calendarDate === "2027-02-30" ? 400 : 404),
    );
    assert.equal(called, calendarDate === "2027-01-04");
  });
});
