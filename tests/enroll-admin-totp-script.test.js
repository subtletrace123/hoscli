const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const test = require("node:test");

const { enrollAdminTotpForAccount, formatEnrollmentOutput } = require("../scripts/enroll-admin-totp");

test("TOTP enrollment command requires migration database access and an external encryption key", async () => {
  let poolCreated = false;

  await assert.rejects(enrollAdminTotpForAccount({
    loginId: "admin-a",
    environment: { DATABASE_URL: "postgres://app", ADMIN_TOTP_ENCRYPTION_KEY: "" },
    createPool() { poolCreated = true; throw new Error("must not connect"); },
  }), /DATABASE_MIGRATION_URL and ADMIN_TOTP_ENCRYPTION_KEY are required/);
  assert.equal(poolCreated, false);
});

test("TOTP enrollment command stores a generated credential using the migration connection", async () => {
  const sqlCalls = [];
  const migrationUrl = "postgres://migration-role";
  const encryptionKey = randomBytes(32).toString("base64");
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [{
        id: "admin-1", login_id: "admin-a", role: "admin", status: "active",
      }] };
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql, parameters = []) { sqlCalls.push({ sql, parameters }); return { rows: [] }; },
        release() {},
      };
    },
    async end() { sqlCalls.push({ sql: "END" }); },
  };
  const poolOptions = [];

  const result = await enrollAdminTotpForAccount({
    loginId: "admin-a",
    environment: { NODE_ENV: "production", DATABASE_MIGRATION_URL: migrationUrl, ADMIN_TOTP_ENCRYPTION_KEY: encryptionKey },
    createPool(options) { poolOptions.push(options); return pool; },
    secretGenerator: () => "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    clock: { now: () => new Date("2027-01-01T00:00:00Z") },
  });

  assert.equal(result.accountLoginId, "admin-a");
  assert.match(result.provisioningUri, /^otpauth:\/\/totp\//);
  assert.deepEqual(poolOptions, [{ connectionString: migrationUrl, environment: {
    NODE_ENV: "production", DATABASE_MIGRATION_URL: migrationUrl, ADMIN_TOTP_ENCRYPTION_KEY: encryptionKey,
  } }]);
  assert.ok(sqlCalls.some(({ sql, parameters }) => /INSERT INTO admin_totp_credentials/i.test(sql)
    && parameters[1] !== "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"));
  assert.ok(sqlCalls.some(({ sql }) => /admin_totp_credential_configured/.test(sql)));
  assert.equal(sqlCalls.at(-1).sql, "END");
});

test("TOTP enrollment output supports authenticator manual entry without hiding the URI format", () => {
  const output = formatEnrollmentOutput({
    accountLoginId: "admin-a",
    provisioningUri: "otpauth://totp/hoscli:admin-a?secret=JBSWY3DPEHPK3PXP&issuer=hoscli&algorithm=SHA1&digits=6&period=30",
  });

  assert.match(output, /Manual setup key \(Base32\): JBSWY3DPEHPK3PXP/);
  assert.match(output, /Provisioning URI: otpauth:\/\/totp\//);
  assert.match(output, /Treat these values as passwords/);
});
