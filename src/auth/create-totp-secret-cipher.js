const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");

function decodeEncryptionKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new TypeError("TOTP encryption key must be a Base64-encoded 32-byte key");
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new TypeError("TOTP encryption key must be a Base64-encoded 32-byte key");
  }
  return key;
}

function createTotpSecretCipher(encryptionKey) {
  const key = decodeEncryptionKey(encryptionKey);

  return {
    encrypt(secret) {
      if (typeof secret !== "string" || secret.length === 0) throw new TypeError("TOTP secret is required");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join("$");
    },

    decrypt(envelope) {
      const match = typeof envelope === "string"
        ? /^v1\$([A-Za-z0-9_-]{16})\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]+)$/.exec(envelope)
        : null;
      if (!match) throw new TypeError("Invalid TOTP secret envelope");
      const [, encodedIv, encodedTag, encodedCiphertext] = match;
      const iv = Buffer.from(encodedIv, "base64url");
      const tag = Buffer.from(encodedTag, "base64url");
      const ciphertext = Buffer.from(encodedCiphertext, "base64url");
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
        throw new TypeError("Invalid TOTP secret envelope");
      }
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    },
  };
}

module.exports = { createTotpSecretCipher };
