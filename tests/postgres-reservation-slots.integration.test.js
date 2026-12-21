const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

const databaseUrl = process.env.TEST_DATABASE_RLS_URL ?? process.env.DATABASE_URL;

async function assertRejectedWithoutAbortingTransaction(client, operation, expectedError) {
  await client.query("SAVEPOINT expected_rejection");
  await assert.rejects(operation(), expectedError);
  await client.query("ROLLBACK TO SAVEPOINT expected_rejection");
  await client.query("RELEASE SAVEPOINT expected_rejection");
}

test("PostgreSQL reservation slots allow clinic counter updates but restrict capacity to hospital staff", {
  skip: !databaseUrl,
}, async () => {
  const pool = createPostgresPool({
    connectionString: databaseUrl,
    sslMode: process.env.PGSSLMODE ?? "require",
  });
  const client = await pool.connect();
  const hospitalStaffId = randomUUID();
  const date = "2097-06-12";
  const time = "10:15";
  const category = "胃";

  try {
    await runPostgresMigrations(pool, path.join(__dirname, "..", "migrations"));
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO accounts (id, login_id, role, password_hash) VALUES ($1, $2, 'hospital_staff', 'test-hash')",
      [hospitalStaffId, `slot-rls-${hospitalStaffId}`],
    );
    await client.query("SET LOCAL ROLE hoscli_app");
    await client.query("SELECT set_config('app.actor_role', $1, true)", ["hospital_staff"]);
    await client.query(
      `INSERT INTO reservation_slots (visit_date, visit_time, referral_category, capacity, configured_by_account_id)
       VALUES ($1, $2, $3, 2, $4)`,
      [date, time, category, hospitalStaffId],
    );

    await client.query("SELECT set_config('app.actor_role', $1, true)", ["clinic"]);
    const firstClaim = await client.query(
      `UPDATE reservation_slots SET reserved_count = reserved_count + 1
       WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3 AND capacity > reserved_count
       RETURNING reserved_count`,
      [date, time, category],
    );
    const secondClaim = await client.query(
      `UPDATE reservation_slots SET reserved_count = reserved_count + 1
       WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3 AND capacity > reserved_count
       RETURNING reserved_count`,
      [date, time, category],
    );
    const fullClaim = await client.query(
      `UPDATE reservation_slots SET reserved_count = reserved_count + 1
       WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3 AND capacity > reserved_count
       RETURNING reserved_count`,
      [date, time, category],
    );
    assert.deepEqual(firstClaim.rows.map(({ reserved_count }) => reserved_count), [1]);
    assert.deepEqual(secondClaim.rows.map(({ reserved_count }) => reserved_count), [2]);
    assert.deepEqual(fullClaim.rows, []);

    await assertRejectedWithoutAbortingTransaction(
      client,
      () => client.query(
        "UPDATE reservation_slots SET capacity = 3 WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3",
        [date, time, category],
      ),
      { code: "42501" },
    );
    await assertRejectedWithoutAbortingTransaction(
      client,
      () => client.query(
        `INSERT INTO reservation_slots (visit_date, visit_time, referral_category, capacity, configured_by_account_id)
         VALUES ($1, $2, '大腸', 1, $3)`,
        [date, time, hospitalStaffId],
      ),
      { code: "42501" },
    );

    await client.query("SELECT set_config('app.actor_role', $1, true)", ["hospital_staff"]);
    const updated = await client.query(
      "UPDATE reservation_slots SET capacity = 3 WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3 RETURNING capacity, reserved_count",
      [date, time, category],
    );
    assert.deepEqual(updated.rows, [{ capacity: 3, reserved_count: 2 }]);
  } finally {
    try { await client.query("ROLLBACK"); } finally {
      client.release();
      await pool.end();
    }
  }
});
