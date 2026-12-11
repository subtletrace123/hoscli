const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createSqlAuditEventRepository,
  createSqlLoginFailureStateRepository,
} = require("../src/data/create-sql-auth-state-repositories");

test("SQL login failure repository loads and saves persisted state", async () => {
  const calls = [];
  const row = {
    consecutive_failures: 4,
    restriction_stage: 0,
    blocked_until: null,
    last_failed_at: new Date("2026-12-11T01:00:00.000Z"),
  };
  const repository = createSqlLoginFailureStateRepository({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: /SELECT/i.test(sql) ? [row] : [] };
    },
  });

  assert.deepEqual(await repository.findByAccountId("account-1"), {
    consecutiveFailures: 4,
    restrictionStage: 0,
    blockedUntil: null,
    lastFailedAt: row.last_failed_at,
  });
  await repository.save("account-1", {
    consecutiveFailures: 5,
    restrictionStage: 1,
    blockedUntil: new Date("2026-12-11T01:05:00.000Z"),
    lastFailedAt: row.last_failed_at,
  });

  assert.match(calls[0].sql, /SELECT[\s\S]+FROM login_failure_states/i);
  assert.match(calls[1].sql, /INSERT INTO login_failure_states[\s\S]+ON CONFLICT/i);
  assert.deepEqual(calls[1].parameters, [
    "account-1",
    5,
    1,
    new Date("2026-12-11T01:05:00.000Z"),
    row.last_failed_at,
  ]);
});

test("SQL login failure repository registers failures atomically under a row lock", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT[\s\S]+FOR UPDATE/i.test(sql)) {
        return { rows: [{
          consecutive_failures: 4,
          restriction_stage: 0,
          blocked_until: null,
          last_failed_at: new Date("2026-12-11T01:00:00.000Z"),
        }] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlLoginFailureStateRepository({
    async query(sql, parameters) { calls.push({ sql, parameters }); return { rows: [] }; },
    async connect() { return client; },
  });
  const failedAt = new Date("2026-12-11T01:00:01.000Z");

  const result = await repository.registerFailure("account-1", failedAt, 24 * 60 * 60 * 1000);

  assert.deepEqual(result.previousState, {
    consecutiveFailures: 4,
    restrictionStage: 0,
    blockedUntil: null,
    lastFailedAt: new Date("2026-12-11T01:00:00.000Z"),
  });
  assert.deepEqual(result.state, {
    consecutiveFailures: 5,
    restrictionStage: 1,
    blockedUntil: new Date("2026-12-11T01:05:01.000Z"),
    lastFailedAt: failedAt,
  });
  const sql = calls.map((call) => call.sql);
  assert.equal(sql[0], "BEGIN");
  assert.ok(sql.some((statement) => /FOR UPDATE/i.test(statement)));
  assert.ok(sql.some((statement) => /INSERT INTO login_failure_states[\s\S]+ON CONFLICT/i.test(statement)));
  assert.equal(sql.at(-2), "COMMIT");
  assert.equal(sql.at(-1), "RELEASE");
});

test("SQL login failure transaction rolls back and releases its connection on error", async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (/SELECT[\s\S]+FOR UPDATE/i.test(sql)) throw new Error("database failed");
      return { rows: [] };
    },
    release() { calls.push("RELEASE"); },
  };
  const repository = createSqlLoginFailureStateRepository({
    async query() { return { rows: [] }; },
    async connect() { return client; },
  });

  await assert.rejects(
    repository.registerFailure("account-1", new Date(), 60_000),
    /database failed/,
  );
  assert.equal(calls.includes("ROLLBACK"), true);
  assert.equal(calls.at(-1), "RELEASE");
});

test("SQL audit repository strips secrets and stores event metadata", async () => {
  let queryCall;
  const repository = createSqlAuditEventRepository({
    async query(sql, parameters) { queryCall = { sql, parameters }; return { rows: [] }; },
  });
  const createdAt = new Date("2026-12-11T01:00:00.000Z");

  await repository.save({
    eventType: "login_failed",
    accountId: "account-1",
    clinicId: "clinic-1",
    createdAt,
    password: "must-not-persist",
  });

  assert.match(queryCall.sql, /INSERT INTO audit_logs/i);
  assert.deepEqual(queryCall.parameters.slice(0, 4), [
    "login_failed",
    "account-1",
    "clinic-1",
    createdAt,
  ]);
  assert.deepEqual(JSON.parse(queryCall.parameters[4]), {});
  assert.equal(queryCall.parameters.join(" ").includes("must-not-persist"), false);
});
