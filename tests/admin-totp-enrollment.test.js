const assert = require("node:assert/strict");
const test = require("node:test");

const { enrollAdminTotp } = require("../src/auth/enroll-admin-totp");

test("active admin enrollment stores only the encrypted secret and returns one provisioning URI", async () => {
  const calls = [];
  const account = { id: "admin-1", loginId: "admin@example.test", role: "admin", status: "active" };
  const createdAt = new Date("2027-01-01T00:00:00Z");

  const result = await enrollAdminTotp("admin@example.test", {
    accountRepository: { async findByLoginId(loginId) { calls.push(["find", loginId]); return account; } },
    credentialRepository: { async enrollForAccount(...args) { calls.push(["enroll", ...args]); } },
    secretCipher: { encrypt(secret) { calls.push(["encrypt", secret]); return "v1$encrypted-value"; } },
    secretGenerator: () => "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    clock: { now: () => createdAt },
  });

  assert.deepEqual(result, {
    accountLoginId: "admin@example.test",
    provisioningUri: "otpauth://totp/hoscli:admin%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=hoscli&algorithm=SHA1&digits=6&period=30",
  });
  assert.deepEqual(calls, [
    ["find", "admin@example.test"],
    ["encrypt", "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"],
    ["enroll", "admin-1", "v1$encrypted-value", createdAt],
  ]);
});

test("TOTP enrollment rejects unknown, inactive, and non-admin accounts without creating credentials", async (t) => {
  for (const [name, account] of [
    ["unknown", null],
    ["inactive", { id: "admin-1", loginId: "admin-a", role: "admin", status: "suspended" }],
    ["non-admin", { id: "clinic-1", loginId: "clinic-a", role: "clinic", status: "active" }],
  ]) await t.test(name, async () => {
    let generated = false;
    let saved = false;
    await assert.rejects(enrollAdminTotp("login", {
      accountRepository: { async findByLoginId() { return account; } },
      credentialRepository: { async enrollForAccount() { saved = true; } },
      secretCipher: { encrypt(value) { return value; } },
      secretGenerator() { generated = true; return "JBSWY3DPEHPK3PXP"; },
      clock: { now: () => new Date() },
    }), (error) => error.status === 404 && error.code === "NOT_FOUND");
    assert.equal(generated, false);
    assert.equal(saved, false);
  });
});
