const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const test = require("node:test");

const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");
const { generateTotpCode } = require("../src/auth/totp");
const { createTotpVerifier } = require("../src/auth/create-totp-verifier");

test("hospital TOTP verifier decrypts the account secret and consumes the matching code counter", async () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const account = { id: "hospital-staff-1", role: "hospital_staff" };
  const accepted = [];
  const verifier = createTotpVerifier({
    credentialRepository: {
      async findByAccountId(accountId) {
        assert.equal(accountId, account.id);
        return {
          encryptedSecret: createTotpSecretCipher(encryptionKey).encrypt(secret),
          lastAcceptedCounter: "0",
        };
      },
      async acceptCounter(...args) { accepted.push(args); return true; },
    },
    encryptionKey,
    clock: { now: () => new Date(59_000) },
    window: 0,
  });

  assert.equal(await verifier.verify(generateTotpCode(secret, 59_000), account), true);
  assert.deepEqual(accepted, [[account.id, 1]]);
});

test("hospital TOTP verifier rejects a replayed counter without advancing it", async () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  let counterConsumed = false;
  const verifier = createTotpVerifier({
    credentialRepository: {
      async findByAccountId() {
        return {
          encryptedSecret: createTotpSecretCipher(encryptionKey).encrypt(secret),
          lastAcceptedCounter: "1",
        };
      },
      async acceptCounter() { counterConsumed = true; return true; },
    },
    encryptionKey,
    clock: { now: () => new Date(59_000) },
    window: 0,
  });

  assert.equal(await verifier.verify(generateTotpCode(secret, 59_000), { id: "hospital-staff-1" }), false);
  assert.equal(counterConsumed, false);
});
