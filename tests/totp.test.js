const assert = require("node:assert/strict");
const test = require("node:test");

const { generateTotpCode, findMatchingTotpCounter, createTotpProvisioningUri } = require("../src/auth/totp");

test("TOTP matches the RFC 6238 SHA-1 test vectors", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  assert.equal(generateTotpCode(secret, 59_000, { digits: 8 }), "94287082");
  assert.equal(generateTotpCode(secret, 59_000), "287082");
  assert.equal(generateTotpCode(secret, 1_111_111_109_000, { digits: 8 }), "07081804");
});

test("TOTP accepts only the current counter or configured adjacent windows", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const now = 59_000;

  assert.equal(findMatchingTotpCounter(secret, "287082", now, { window: 0 }), 1);
  assert.equal(findMatchingTotpCounter(secret, generateTotpCode(secret, 30_000), now, { window: 1 }), 1);
  assert.equal(findMatchingTotpCounter(secret, "000000", now, { window: 0 }), null);
  assert.equal(findMatchingTotpCounter(secret, "12x456", now), null);
});

test("TOTP secret generation returns a 160-bit Base32 secret", () => {
  const { generateTotpSecret } = require("../src/auth/totp");
  const secret = generateTotpSecret();

  assert.match(secret, /^[A-Z2-7]+$/);
  assert.equal(secret.length, 32);
});

test("TOTP provisioning URI encodes account and authenticator settings", () => {
  assert.equal(
    createTotpProvisioningUri("JBSWY3DPEHPK3PXP", "admin@example.test", "hoscli"),
    "otpauth://totp/hoscli:admin%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=hoscli&algorithm=SHA1&digits=6&period=30",
  );
});
