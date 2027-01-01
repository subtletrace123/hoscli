const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { createSqlHospitalTotpCredentialRepository } = require("../src/data/create-sql-hospital-totp-credential-repository");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

test("PostgreSQL hospital TOTP credentials are isolated by account RLS", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const pool = createPostgresPool();
  const accountA = randomUUID();
  const accountB = randomUUID();
  let roleClient;

  try {
    await runPostgresMigrations(pool, path.join(__dirname, "..", "migrations"));
    for (const [accountId, loginId, secretCiphertext] of [
      [accountA, `hospital-a-${randomUUID()}`, "v1$synthetic-account-a"],
      [accountB, `hospital-b-${randomUUID()}`, "v1$synthetic-account-b"],
    ]) {
      await pool.query(
        "INSERT INTO accounts (id, login_id, role, password_hash) VALUES ($1, $2, 'hospital_staff', 'synthetic-hash')",
        [accountId, loginId],
      );
      await pool.query(
        "INSERT INTO hospital_totp_credentials (account_id, secret_ciphertext) VALUES ($1, $2)",
        [accountId, secretCiphertext],
      );
    }

    roleClient = await pool.connect();
    await roleClient.query("SET ROLE hoscli_app");
    const repository = createSqlHospitalTotpCredentialRepository({
      async connect() {
        return { query: (...args) => roleClient.query(...args), release() {} };
      },
    });

    assert.deepEqual(await repository.findByAccountId(accountA), {
      encryptedSecret: "v1$synthetic-account-a",
      lastAcceptedCounter: "-1",
    });
    assert.equal(await repository.acceptCounter(accountA, 1), true);

    await roleClient.query("BEGIN");
    await roleClient.query("SELECT set_config('app.account_id', $1, true)", [accountA]);
    const otherCredential = await roleClient.query(
      "SELECT account_id FROM hospital_totp_credentials WHERE account_id = $1",
      [accountB],
    );
    assert.deepEqual(otherCredential.rows, []);
    const otherCounterUpdate = await roleClient.query(
      "UPDATE hospital_totp_credentials SET last_accepted_counter = 1 WHERE account_id = $1 RETURNING account_id",
      [accountB],
    );
    assert.deepEqual(otherCounterUpdate.rows, []);
    await roleClient.query("COMMIT");
  } finally {
    if (roleClient) {
      await roleClient.query("RESET ROLE").catch(() => {});
      roleClient.release();
    }
    await pool.query("DELETE FROM accounts WHERE id = ANY($1::uuid[])", [[accountA, accountB]]).catch(() => {});
    await pool.end();
  }
});
