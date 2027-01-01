const { createSqlAccountTotpCredentialRepository } = require("./create-sql-account-totp-credential-repository");

function createSqlAdminTotpCredentialRepository(db) {
  return createSqlAccountTotpCredentialRepository(db, "admin");
}

module.exports = { createSqlAdminTotpCredentialRepository };
