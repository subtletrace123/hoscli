const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const test = require("node:test");

const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");

test("TOTP secret encryption can be decrypted only with the same 256-bit key", () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const cipher = createTotpSecretCipher(encryptionKey);
  const encrypted = cipher.encrypt("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");

  assert.match(encrypted, /^v1\$/);
  assert.equal(encrypted.includes("JBSWY3DPEHPK3PXP"), false);
  assert.equal(cipher.decrypt(encrypted), "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");
  assert.throws(() => createTotpSecretCipher(randomBytes(32).toString("base64")).decrypt(encrypted));
});

test("TOTP secret cipher rejects invalid keys, malformed envelopes, and tampering", () => {
  assert.throws(() => createTotpSecretCipher("hard-coded-key"), /32-byte/);
  const cipher = createTotpSecretCipher(randomBytes(32).toString("base64"));
  assert.throws(() => cipher.decrypt("plaintext-secret"), /envelope/);

  const encrypted = cipher.encrypt("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");
  const parts = encrypted.split("$");
  parts[3] = `${parts[3][0] === "A" ? "B" : "A"}${parts[3].slice(1)}`;
  assert.throws(() => cipher.decrypt(parts.join("$")));
});
