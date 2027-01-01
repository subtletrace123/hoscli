const assert = require("node:assert/strict");
const test = require("node:test");

const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");
const { createClinicLoginRuntime } = require("../src/web/create-clinic-login-runtime");

test("hospital login runtime requires the hospital TOTP verifier before issuing a session", async () => {
  const queries = [];
  const accountRow = {
    id: "hospital-staff-1",
    clinic_id: null,
    login_id: "hospital-office-a",
    role: "hospital_staff",
    password_hash: "stored-hash",
    status: "active",
    must_change_password: false,
    password_changed_at: null,
  };
  const encryptionKey = Buffer.alloc(32, 7).toString("base64");
  const encryptedSecret = createTotpSecretCipher(encryptionKey).encrypt("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  const pool = {
    async query(sql, parameters = []) {
      queries.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [accountRow] };
      if (/FROM login_failure_states/i.test(sql)) return { rows: [] };
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql, parameters = []) {
          queries.push({ sql, parameters });
          if (/FROM hospital_totp_credentials/i.test(sql)) return { rows: [{
            account_id: accountRow.id,
            secret_ciphertext: encryptedSecret,
            last_accepted_counter: "0",
          }] };
          if (/UPDATE hospital_totp_credentials/i.test(sql)) return { rows: [{ account_id: accountRow.id }] };
          return { rows: [] };
        },
        release() {},
      };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: {
      NODE_ENV: "production",
      DATABASE_URL: "postgres://hospital-db",
      HOSPITAL_TOTP_ENCRYPTION_KEY: encryptionKey,
    },
    createPool: () => pool,
    passwordVerifier: { async verify() { return true; } },
    clock: { now: () => new Date(59_000) },
    sessionIdGenerator: () => "hospital-session-1",
  });

  const response = await runtime.hospitalLoginHandler({
    body: { loginId: "hospital-office-a", password: "correct", secondFactor: "287082" },
  });

  assert.ok(queries.some(({ sql }) => /FROM hospital_totp_credentials/i.test(sql)));
  assert.ok(queries.some(({ sql, parameters }) => /UPDATE hospital_totp_credentials/i.test(sql) && parameters[1] === 1));
  assert.match(response.setCookie, /^__Host-session=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.ok(queries.some(({ sql }) => /INSERT INTO sessions/i.test(sql)));
  assert.ok(queries.some(({ sql, parameters }) => /INSERT INTO audit_logs/i.test(sql) && parameters[0] === "login_succeeded"));
  await runtime.close();
});
