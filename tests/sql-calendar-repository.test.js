const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlCalendarRepository } = require("../src/data/create-sql-calendar-repository");

test("calendar repository checks hospital closure dates with a parameterized query", async () => {
  const calls = [];
  const repository = createSqlCalendarRepository({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [{ calendar_date: "2027-01-04" }] };
    },
  });

  assert.equal(await repository.isHospitalClosed("2027-01-04"), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM calendar_exceptions[\s\S]*WHERE calendar_date = \$1/i);
  assert.deepEqual(calls[0].parameters, ["2027-01-04"]);
});

test("calendar repository reports a date without a closure as open", async () => {
  const repository = createSqlCalendarRepository({
    async query() { return { rows: [] }; },
  });

  assert.equal(await repository.isHospitalClosed("2027-01-04"), false);
});

test("calendar repository lists hospital closures in date order", async () => {
  const calls = [];
  const repository = createSqlCalendarRepository({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [
        { calendar_date: "2027-01-04", reason: "Holiday", created_at: new Date("2027-01-01T00:00:00Z") },
      ] };
    },
  });

  assert.deepEqual(await repository.listHospitalClosures(), [
    { calendarDate: "2027-01-04", reason: "Holiday", createdAt: new Date("2027-01-01T00:00:00Z") },
  ]);
  assert.match(calls[0].sql, /FROM calendar_exceptions[\s\S]*ORDER BY calendar_date/i);
  assert.deepEqual(calls[0].parameters, []);
});

test("adding a closure and its audit event commits together", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/INSERT INTO calendar_exceptions/i.test(sql)) {
        return { rows: [{ calendar_date: "2027-01-04", reason: "Holiday", created_at: parameters[2] }] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlCalendarRepository({ async connect() { return client; } });
  const createdAt = new Date("2027-01-01T00:00:00Z");

  assert.deepEqual(await repository.addHospitalClosure("2027-01-04", "Holiday", { accountId: "admin-1", role: "admin" }, createdAt), {
    calendarDate: "2027-01-04", reason: "Holiday", createdAt,
  });
  assert.equal(calls[0].sql, "BEGIN");
  assert.equal(calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  assert.deepEqual(calls[1].parameters, ["admin"]);
  assert.match(calls[2].sql, /INSERT INTO calendar_exceptions[\s\S]*ON CONFLICT \(calendar_date\) DO NOTHING/i);
  assert.match(calls[3].sql, /INSERT INTO audit_logs/i);
  assert.deepEqual(calls[3].parameters, ["admin-1", createdAt, JSON.stringify({ role: "admin", calendarDate: "2027-01-04", reason: "Holiday" })]);
  assert.equal(calls[4].sql, "COMMIT");
  assert.equal(calls[5].sql, "RELEASE");
});

test("removing a closure records an audit event and returns the removed closure", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/DELETE FROM calendar_exceptions/i.test(sql)) {
        return { rows: [{ calendar_date: "2027-01-04", reason: "Holiday", created_at: new Date("2027-01-01T00:00:00Z") }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlCalendarRepository({ async connect() { return client; } });
  const removedAt = new Date("2027-01-02T00:00:00Z");

  assert.equal((await repository.removeHospitalClosure("2027-01-04", { accountId: "admin-1", role: "admin" }, removedAt)).reason, "Holiday");
  assert.deepEqual(calls[1].parameters, ["admin"]);
  assert.match(calls[2].sql, /DELETE FROM calendar_exceptions[\s\S]*WHERE calendar_date = \$1/i);
  assert.match(calls[3].sql, /hospital_calendar_closure_removed/);
  assert.deepEqual(calls[3].parameters, ["admin-1", removedAt, JSON.stringify({ role: "admin", calendarDate: "2027-01-04" })]);
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("a failed audit write rolls back a closure mutation", async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (/INSERT INTO audit_logs/i.test(sql)) throw new Error("audit unavailable");
      return { rows: [{ calendar_date: "2027-01-04", reason: "Holiday", created_at: new Date() }] };
    },
    release() {},
  };
  const repository = createSqlCalendarRepository({ async connect() { return client; } });

  await assert.rejects(repository.addHospitalClosure("2027-01-04", "Holiday", { accountId: "admin-1", role: "admin" }, new Date()), /audit unavailable/);
  assert.equal(calls.at(-1), "ROLLBACK");
});
