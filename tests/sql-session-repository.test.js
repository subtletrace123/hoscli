const assert = require("node:assert/strict");
const test = require("node:test");
const { createSqlSessionRepository } = require("../src/data/create-sql-session-repository");

test("SQL session repository persists only session fields owned by the session table", async () => {
  const calls = [];
  const repository = createSqlSessionRepository({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [] };
    },
  });
  const session = {
    id: "session-1",
    accountId: "account-1",
    role: "clinic",
    clinicId: "clinic-1",
    authenticatedAt: new Date("2026-12-11T01:00:00.000Z"),
    expiresAt: new Date("2026-12-11T05:00:00.000Z"),
    access: "password_change_only",
  };

  await repository.save(session);

  assert.match(calls[0].sql, /INSERT INTO sessions/i);
  assert.deepEqual(calls[0].parameters, [
    "session-1",
    "account-1",
    "password_change_only",
    session.authenticatedAt,
    session.expiresAt,
  ]);
  assert.doesNotMatch(calls[0].sql, /role|clinic_id/i);
});

test("SQL session repository hydrates account role and clinic from the database", async () => {
  const calls = [];
  const row = {
    id: "session-1",
    account_id: "account-1",
    role: "clinic",
    clinic_id: "clinic-1",
    access: null,
    authenticated_at: new Date("2026-12-11T01:00:00.000Z"),
    expires_at: new Date("2026-12-11T05:00:00.000Z"),
    revoked_at: null,
  };
  const repository = createSqlSessionRepository({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [row] };
    },
  });

  const session = await repository.findById("session-1");

  assert.match(calls[0].sql, /JOIN accounts/i);
  assert.match(calls[0].sql, /WHERE sessions\.id\s*=\s*\$1/i);
  assert.deepEqual(calls[0].parameters, ["session-1"]);
  assert.deepEqual(session, {
    id: "session-1",
    accountId: "account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: null,
    authenticatedAt: row.authenticated_at,
    expiresAt: row.expires_at,
    revokedAt: null,
  });
});

test("SQL session repository revokes a session without changing its first revocation time", async () => {
  const calls = [];
  const repository = createSqlSessionRepository({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [] };
    },
  });
  const revokedAt = new Date("2026-12-11T02:00:00.000Z");

  await repository.revoke("session-1", revokedAt);

  assert.match(calls[0].sql, /UPDATE sessions/i);
  assert.match(calls[0].sql, /COALESCE\(revoked_at,\s*\$1\)/i);
  assert.match(calls[0].sql, /WHERE id\s*=\s*\$2/i);
  assert.deepEqual(calls[0].parameters, [revokedAt, "session-1"]);
});
