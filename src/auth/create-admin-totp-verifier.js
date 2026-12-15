const { createTotpSecretCipher } = require("./create-totp-secret-cipher");
const { findMatchingTotpCounter } = require("./totp");

function createAdminTotpVerifier({ credentialRepository, encryptionKey, clock, window = 1 }) {
  const cipher = createTotpSecretCipher(encryptionKey);

  return {
    async verify(code, account) {
      if (typeof account?.id !== "string") return false;
      const credential = await credentialRepository.findByAccountId(account.id);
      if (!credential) return false;

      let secret;
      try {
        secret = cipher.decrypt(credential.encryptedSecret);
      } catch {
        return false;
      }

      let counter;
      try {
        counter = findMatchingTotpCounter(secret, code, clock.now().getTime(), { window });
      } catch {
        return false;
      }
      if (counter === null) return false;

      const lastAcceptedCounter = Number(credential.lastAcceptedCounter);
      if (!Number.isSafeInteger(lastAcceptedCounter) || counter <= lastAcceptedCounter) return false;
      return credentialRepository.acceptCounter(account.id, counter);
    },
  };
}

module.exports = { createAdminTotpVerifier };
