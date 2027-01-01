const { createTotpVerifier } = require("./create-totp-verifier");

function createAdminTotpVerifier(options) {
  return createTotpVerifier(options);
}

module.exports = { createAdminTotpVerifier };
