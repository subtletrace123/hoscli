const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const test = require("node:test");

const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");
const { generateTotpCode } = require("../src/auth/totp");
const { createAdminTotpVerifier } = require("../src/auth/create-admin-totp-verifier");

test("admin TOTP verifier decrypts the account secret and consumes the matched counter", async () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const now = 59_000;
  const calls = [];
  const verifier = createAdminTotpVerifier({
    credentialRepository: {
      async findByAccountId(accountId) {
        calls.push(["find", accountId]);
        return { encryptedSecret: createTotpSecretCipher(encryptionKey).encrypt(secret), lastAcceptedCounter: "0" };
      },
      async acceptCounter(...args) { calls.push(["consume", ...args]); return true; },
    },
    encryptionKey,
    clock: { now: () => new Date(now) },
    window: 0,
  });

  assert.equal(await verifier.verify("287082", { id: "admin-1" }), true);
  assert.deepEqual(calls, [["find", "admin-1"], ["consume", "admin-1", 1]]);
});

test("admin TOTP verifier rejects wrong, replayed, and concurrently consumed codes", async (t) => {
  const encryptionKey = randomBytes(32).toString("base64");
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const now = 59_000;
  const validCode = generateTotpCode(secret, now);

  await t.test("wrong code", async () => {
    let consumed = false;
    const verifier = createAdminTotpVerifier({
      credentialRepository: {
        async findByAccountId() { return { encryptedSecret: createTotpSecretCipher(encryptionKey).encrypt(secret), lastAcceptedCounter: "0" }; },
        async acceptCounter() { consumed = true; return true; },
      }, encryptionKey, clock: { now: () => new Date(now) }, window: 0,
    });
    assert.equal(await verifier.verify("000000", { id: "admin-1" }), false);
    assert.equal(consumed, false);
  });

  await t.test("replay from a previously accepted counter", async () => {
    let consumed = false;
    const verifier = createAdminTotpVerifier({
      credentialRepository: {
        async findByAccountId() { return { encryptedSecret: createTotpSecretCipher(encryptionKey).encrypt(secret), lastAcceptedCounter: "1" }; },
        async acceptCounter() { consumed = true; return true; },
      }, encryptionKey, clock: { now: () => new Date(now) }, window: 0,
    });
    assert.equal(await verifier.verify(validCode, { id: "admin-1" }), false);
    assert.equal(consumed, false);
  });

  await t.test("atomic counter conflict from another request", async () => {
    const verifier = createAdminTotpVerifier({
      credentialRepository: {
        async findByAccountId() { return { encryptedSecret: createTotpSecretCipher(encryptionKey).encrypt(secret), lastAcceptedCounter: "0" }; },
        async acceptCounter() { return false; },
      }, encryptionKey, clock: { now: () => new Date(now) }, window: 0,
    });
    assert.equal(await verifier.verify(validCode, { id: "admin-1" }), false);
  });
});

test("admin TOTP verifier fails closed for missing credentials or invalid encryption data", async (t) => {
  for (const record of [null, { encryptedSecret: "tampered", lastAcceptedCounter: "-1" }]) {
    await t.test(record ? "invalid envelope" : "missing enrollment", async () => {
      const verifier = createAdminTotpVerifier({
        credentialRepository: { async findByAccountId() { return record; }, async acceptCounter() { throw new Error("must not consume"); } },
        encryptionKey: randomBytes(32).toString("base64"),
        clock: { now: () => new Date(59_000) },
      });
      assert.equal(await verifier.verify("287082", { id: "admin-1" }), false);
    });
  }
});
