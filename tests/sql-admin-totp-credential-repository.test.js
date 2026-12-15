const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlAdminTotpCredentialRepository } = require("../src/data/create-sql-admin-totp-credential-repository");

test("admin TOTP credential lookup scopes its RLS context to the account", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT account_id, secret_ciphertext/i.test(sql)) {
        return { rows: [{ account_id: "admin-1", secret_ciphertext: "v1$encrypted", last_accepted_counter: "42" }] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlAdminTotpCredentialRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.findByAccountId("admin-1"), {
    encryptedSecret: "v1$encrypted", lastAcceptedCounter: "42",
  });
  assert.equal(calls[0].sql, "BEGIN");
  assert.equal(calls[1].sql, "SELECT set_config('app.account_id', $1, true)");
  assert.deepEqual(calls[1].parameters, ["admin-1"]);
  assert.match(calls[2].sql, /FROM admin_totp_credentials\s+WHERE account_id = \$1/);
  assert.deepEqual(calls[2].parameters, ["admin-1"]);
  assert.equal(calls.at(-2).sql, "COMMIT");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("TOTP counter is atomically advanced only once", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      return { rows: sql.startsWith("UPDATE admin_totp_credentials") ? [{ account_id: parameters[0] }] : [] };
    },
    release() {},
  };
  const repository = createSqlAdminTotpCredentialRepository({ async connect() { return client; } });

  assert.equal(await repository.acceptCounter("admin-1", 43), true);
  assert.equal(calls[1].sql, "SELECT set_config('app.account_id', $1, true)");
  assert.match(calls[2].sql, /last_accepted_counter < \$2\s+RETURNING account_id/);
  assert.deepEqual(calls[2].parameters, ["admin-1", 43]);
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("TOTP counter transaction rolls back on a database failure and releases its client", async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.startsWith("UPDATE admin_totp_credentials")) throw new Error("database unavailable");
      return { rows: [] };
    },
    release() { calls.push("RELEASE"); },
  };
  const repository = createSqlAdminTotpCredentialRepository({ async connect() { return client; } });

  await assert.rejects(repository.acceptCounter("admin-1", 43), /database unavailable/);
  assert.equal(calls.at(-2), "ROLLBACK");
  assert.equal(calls.at(-1), "RELEASE");
});

test("admin TOTP enrollment upserts the encrypted credential and writes a secret-free audit event", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlAdminTotpCredentialRepository({ async connect() { return client; } });
  const createdAt = new Date("2027-01-01T00:00:00Z");

  await repository.enrollForAccount("admin-1", "v1$encrypted-value", createdAt);

  assert.match(calls[2].sql, /INSERT INTO admin_totp_credentials[\s\S]*ON CONFLICT \(account_id\) DO UPDATE/i);
  assert.deepEqual(calls[2].parameters, ["admin-1", "v1$encrypted-value", createdAt]);
  assert.match(calls[3].sql, /INSERT INTO audit_logs/i);
  assert.deepEqual(calls[3].parameters, ["admin-1", createdAt, JSON.stringify({ role: "admin" })]);
  assert.equal(calls.at(-2).sql, "COMMIT");
  assert.equal(calls.at(-1).sql, "RELEASE");
});
