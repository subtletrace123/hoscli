const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const test = require("node:test");

const { enrollHospitalStaffTotpForAccount } = require("../scripts/enroll-hospital-staff-totp");

test("hospital TOTP enrollment requires migration access and its separate encryption key", async () => {
  let poolCreated = false;

  await assert.rejects(enrollHospitalStaffTotpForAccount({
    loginId: "hospital-a",
    environment: { DATABASE_URL: "postgres://app", HOSPITAL_TOTP_ENCRYPTION_KEY: "" },
    createPool() { poolCreated = true; throw new Error("must not connect"); },
  }), /DATABASE_MIGRATION_URL and HOSPITAL_TOTP_ENCRYPTION_KEY are required/);
  assert.equal(poolCreated, false);
});

test("hospital TOTP enrollment stores encrypted credentials through the migration connection", async () => {
  const sqlCalls = [];
  const migrationUrl = "postgres://migration-role";
  const encryptionKey = randomBytes(32).toString("base64");
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [{
        id: "hospital-staff-1", login_id: "hospital-a", role: "hospital_staff", status: "active",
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

  const result = await enrollHospitalStaffTotpForAccount({
    loginId: "hospital-a",
    environment: {
      NODE_ENV: "production",
      DATABASE_MIGRATION_URL: migrationUrl,
      HOSPITAL_TOTP_ENCRYPTION_KEY: encryptionKey,
    },
    createPool: () => pool,
    secretGenerator: () => "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    clock: { now: () => new Date("2027-01-01T00:00:00Z") },
  });

  assert.equal(result.accountLoginId, "hospital-a");
  assert.match(result.provisioningUri, /^otpauth:\/\/totp\//);
  assert.ok(sqlCalls.some(({ sql, parameters }) => /INSERT INTO hospital_totp_credentials/i.test(sql)
    && parameters[1] !== "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"));
  assert.ok(sqlCalls.some(({ sql }) => /hospital_staff_totp_credential_configured/.test(sql)));
  assert.equal(sqlCalls.at(-1).sql, "END");
});
