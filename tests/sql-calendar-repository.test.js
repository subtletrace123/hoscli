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
