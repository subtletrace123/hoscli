const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TIME_STEP_MS = 30_000;

function decodeBase32(value) {
  if (typeof value !== "string" || !/^[A-Z2-7]+={0,6}$/i.test(value)) {
    throw new TypeError("TOTP secret must be Base32");
  }
  const normalized = value.toUpperCase().replace(/=+$/, "");
  let buffer = 0;
  let bits = 0;
  const bytes = [];
  for (const character of normalized) {
    buffer = (buffer << 5) | BASE32_ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  const secret = Buffer.from(bytes);
  if (secret.length < 10) throw new TypeError("TOTP secret is too short");
  return secret;
}

function encodeBase32(bytes) {
  let buffer = 0;
  let bits = 0;
  let encoded = "";
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32_ALPHABET[(buffer >> bits) & 0x1f];
    }
  }
  if (bits > 0) encoded += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  return encoded;
}

function generateTotpSecret() {
  return encodeBase32(randomBytes(20));
}

function createTotpProvisioningUri(secret, accountLabel, issuer = "hoscli") {
  if (typeof accountLabel !== "string" || accountLabel.trim() === "") throw new TypeError("TOTP account label is required");
  if (typeof issuer !== "string" || issuer.trim() === "") throw new TypeError("TOTP issuer is required");
  decodeBase32(secret);
  const encodedIssuer = encodeURIComponent(issuer);
  const label = `${encodedIssuer}:${encodeURIComponent(accountLabel)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodedIssuer}&algorithm=SHA1&digits=6&period=30`;
}

function generateTotpCode(secret, timestamp, { digits = 6 } = {}) {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("TOTP timestamp must be a non-negative integer");
  if (digits !== 6 && digits !== 8) throw new TypeError("TOTP digits must be 6 or 8");
  const counter = BigInt(Math.floor(timestamp / TIME_STEP_MS));
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", decodeBase32(secret)).update(counterBytes).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % (10 ** digits)).padStart(digits, "0");
}

function findMatchingTotpCounter(secret, code, timestamp, { digits = 6, window = 1 } = {}) {
  if (typeof code !== "string" || !new RegExp(`^\\d{${digits}}$`).test(code)) return null;
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) return null;
  if (!Number.isInteger(window) || window < 0 || window > 2) throw new TypeError("TOTP window must be between 0 and 2");

  const currentCounter = Math.floor(timestamp / TIME_STEP_MS);
  const counters = [currentCounter];
  for (let distance = 1; distance <= window; distance += 1) {
    counters.push(currentCounter - distance, currentCounter + distance);
  }
  for (const counter of counters) {
    if (counter < 0) continue;
    const expected = Buffer.from(generateTotpCode(secret, counter * TIME_STEP_MS, { digits }));
    const supplied = Buffer.from(code);
    if (timingSafeEqual(expected, supplied)) return counter;
  }
  return null;
}

module.exports = {
  TIME_STEP_MS,
  createTotpProvisioningUri,
  decodeBase32,
  encodeBase32,
  findMatchingTotpCounter,
  generateTotpCode,
  generateTotpSecret,
};
