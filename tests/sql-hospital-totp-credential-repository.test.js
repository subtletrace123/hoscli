const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlHospitalTotpCredentialRepository } = require("../src/data/create-sql-hospital-totp-credential-repository");

test("hospital TOTP repository scopes reads and counter updates to the account RLS context", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT account_id, secret_ciphertext/i.test(sql)) {
        return { rows: [{ account_id: "staff-1", secret_ciphertext: "v1$encrypted", last_accepted_counter: "42" }] };
      }
      if (/UPDATE hospital_totp_credentials/i.test(sql)) return { rows: [{ account_id: "staff-1" }] };
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlHospitalTotpCredentialRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.findByAccountId("staff-1"), {
    encryptedSecret: "v1$encrypted", lastAcceptedCounter: "42",
  });
  assert.equal(calls[1].sql, "SELECT set_config('app.account_id', $1, true)");
  assert.deepEqual(calls[1].parameters, ["staff-1"]);
  assert.match(calls[2].sql, /FROM hospital_totp_credentials\s+WHERE account_id = \$1/);
  assert.equal(await repository.acceptCounter("staff-1", 43), true);
  assert.match(calls.find(({ sql }) => /UPDATE hospital_totp_credentials/i.test(sql)).sql, /last_accepted_counter < \$2/);
});

test("hospital TOTP enrollment stores only ciphertext and records a secret-free audit event", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters = []) { calls.push({ sql, parameters }); return { rows: [] }; },
    release() {},
  };
  const repository = createSqlHospitalTotpCredentialRepository({ async connect() { return client; } });
  const createdAt = new Date("2027-01-01T00:00:00Z");

  await repository.enrollForAccount("staff-1", "v1$encrypted-value", createdAt);

  assert.match(calls[2].sql, /INSERT INTO hospital_totp_credentials/i);
  assert.deepEqual(calls[2].parameters, ["staff-1", "v1$encrypted-value", createdAt]);
  assert.match(calls[3].sql, /hospital_staff_totp_credential_configured/);
  assert.deepEqual(calls[3].parameters, ["staff-1", createdAt, JSON.stringify({ role: "hospital_staff" })]);
});
