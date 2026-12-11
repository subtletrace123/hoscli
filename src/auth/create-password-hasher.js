const {
  promisify,
} = require("node:util");
const {
  randomBytes,
  scrypt,
  timingSafeEqual,
} = require("node:crypto");

const scryptAsync = promisify(scrypt);
const SCRYPT_N = 131_072;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const MAX_MEMORY = 160 * 1024 * 1024;

function encode(value) {
  return Buffer.from(value).toString("base64url");
}

function decode(value) {
  return Buffer.from(value, "base64url");
}

function parseHash(encoded) {
  const match = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([^$]+)\$([^$]+)$/.exec(encoded);
  if (!match) return null;

  const [, n, r, p, salt, derivedKey] = match;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (
    !Number.isSafeInteger(params.N) ||
    !Number.isSafeInteger(params.r) ||
    !Number.isSafeInteger(params.p) ||
    params.N < 2 ||
    (params.N & (params.N - 1)) !== 0 ||
    params.r < 1 ||
    params.p < 1 ||
    params.N > SCRYPT_N ||
    params.r > SCRYPT_R ||
    params.p > SCRYPT_P
  ) {
    return null;
  }

  const saltBuffer = decode(salt);
  const keyBuffer = decode(derivedKey);
  if (saltBuffer.length === 0 || keyBuffer.length !== KEY_LENGTH) return null;
  return { ...params, saltBuffer, keyBuffer };
}

function createPasswordHasher() {
  return {
    async hash(password) {
      if (typeof password !== "string") {
        throw new TypeError("Password must be a string");
      }
      const salt = randomBytes(SALT_LENGTH);
      const derivedKey = await scryptAsync(password, salt, KEY_LENGTH, {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
        maxmem: MAX_MEMORY,
      });
      return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${encode(salt)}$${encode(derivedKey)}`;
    },

    async verify(password, encoded) {
      if (typeof password !== "string" || typeof encoded !== "string") {
        return false;
      }
      const parsed = parseHash(encoded);
      if (!parsed) return false;
      try {
        const derivedKey = await scryptAsync(password, parsed.saltBuffer, KEY_LENGTH, {
          N: parsed.N,
          r: parsed.r,
          p: parsed.p,
          maxmem: MAX_MEMORY,
        });
        return timingSafeEqual(parsed.keyBuffer, derivedKey);
      } catch {
        return false;
      }
    },
  };
}

module.exports = { createPasswordHasher };
