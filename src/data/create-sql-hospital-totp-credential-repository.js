const { createSqlAccountTotpCredentialRepository } = require("./create-sql-account-totp-credential-repository");

function createSqlHospitalTotpCredentialRepository(db) {
  return createSqlAccountTotpCredentialRepository(db, "hospital_staff");
}

module.exports = { createSqlHospitalTotpCredentialRepository };
