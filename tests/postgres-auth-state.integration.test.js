const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");
const { createPostgresPool } = require("../src/data/create-postgres-pool");
const {
  createSqlAuditEventRepository,
  createSqlLoginFailureStateRepository,
} = require("../src/data/create-sql-auth-state-repositories");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

test("PostgreSQL persists atomic login restrictions and sanitized audit events", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const pool = createPostgresPool();
  const clinicId = randomUUID();
  const accountId = randomUUID();
  const loginId = `synthetic-${randomUUID()}`;
  const failedAt = new Date("2026-12-11T01:00:00.000Z");
  let clinicCreated = false;
  let accountCreated = false;

  try {
    await runPostgresMigrations(pool, path.join(__dirname, "..", "migrations"));
    await pool.query("INSERT INTO clinics (id, name) VALUES ($1, $2)", [clinicId, "Synthetic Auth State Clinic"]);
    clinicCreated = true;
    await pool.query(
      "INSERT INTO accounts (id, clinic_id, login_id, role, password_hash) VALUES ($1, $2, $3, 'clinic', 'synthetic-hash')",
      [accountId, clinicId, loginId],
    );
    accountCreated = true;

    const failureRepository = createSqlLoginFailureStateRepository(pool);
    const results = await Promise.all(Array.from({ length: 5 }, () =>
      failureRepository.registerFailure(accountId, failedAt, 24 * 60 * 60 * 1000)));
    const state = await failureRepository.findByAccountId(accountId);

    assert.equal(state.consecutiveFailures, 5);
    assert.equal(state.restrictionStage, 1);
    assert.equal(results.filter(({ previousState, state: next }) => next.restrictionStage > previousState.restrictionStage).length, 1);

    const auditRepository = createSqlAuditEventRepository(pool);
    await auditRepository.save({
      eventType: "login_restricted",
      accountId,
      clinicId,
      createdAt: failedAt,
      consecutiveFailures: 5,
      restrictionStage: 1,
      blockedUntil: state.blockedUntil,
      password: "never-store-this",
      details: { accessToken: "never-store-this-either", source: "synthetic-test" },
    });
    const audit = await pool.query(
      "SELECT event_type, account_id, clinic_id, details FROM audit_logs WHERE account_id = $1",
      [accountId],
    );

    assert.equal(audit.rows.length, 1);
    assert.equal(audit.rows[0].event_type, "login_restricted");
    assert.equal(audit.rows[0].details.consecutiveFailures, 5);
    assert.deepEqual(audit.rows[0].details.details, { source: "synthetic-test" });
  } finally {
    try {
      if (accountCreated) {
        await pool.query("DELETE FROM audit_logs WHERE account_id = $1", [accountId]);
        await pool.query("DELETE FROM accounts WHERE id = $1", [accountId]);
      }
      if (clinicCreated) await pool.query("DELETE FROM clinics WHERE id = $1", [clinicId]);
    } finally {
      await pool.end();
    }
  }
});
