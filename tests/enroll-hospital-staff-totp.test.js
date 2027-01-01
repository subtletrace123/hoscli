const assert = require("node:assert/strict");
const test = require("node:test");

const { enrollHospitalStaffTotp } = require("../src/auth/enroll-hospital-staff-totp");

test("hospital TOTP enrollment provisions only active hospital staff accounts", async () => {
  const account = { id: "staff-1", loginId: "hospital-a", role: "hospital_staff", status: "active" };
  let stored;
  const result = await enrollHospitalStaffTotp("hospital-a", {
    accountRepository: { async findByLoginId() { return account; } },
    credentialRepository: { async enrollForAccount(...args) { stored = args; } },
    secretCipher: { encrypt(secret) { return `encrypted:${secret}`; } },
    secretGenerator: () => "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    clock: { now: () => new Date("2027-01-01T00:00:00Z") },
  });

  assert.deepEqual(stored, [
    "staff-1",
    "encrypted:JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    new Date("2027-01-01T00:00:00Z"),
  ]);
  assert.equal(result.accountLoginId, "hospital-a");
  assert.match(result.provisioningUri, /^otpauth:\/\/totp\//);
});

test("hospital TOTP enrollment rejects clinic, admin, inactive, and unknown accounts", async () => {
  for (const account of [
    null,
    { id: "clinic-1", loginId: "clinic-a", role: "clinic", status: "active" },
    { id: "admin-1", loginId: "admin-a", role: "admin", status: "active" },
    { id: "staff-2", loginId: "hospital-b", role: "hospital_staff", status: "suspended" },
  ]) {
    let stored = false;
    await assert.rejects(enrollHospitalStaffTotp("account", {
      accountRepository: { async findByLoginId() { return account; } },
      credentialRepository: { async enrollForAccount() { stored = true; } },
      secretCipher: { encrypt(value) { return value; } },
      clock: { now: () => new Date() },
    }), (error) => error.status === 404 && error.code === "NOT_FOUND");
    assert.equal(stored, false);
  }
});
