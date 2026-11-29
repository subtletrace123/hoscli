const {
  ACCOUNT_BY_LOGIN_ID_QUERY,
  UPDATE_ACCOUNT_PASSWORD_QUERY,
} = require("../auth/account-queries");
const { queryOne } = require("./query-one");

function createSqlAccountRepository(db) {
  return {
    async findByLoginId(loginId) {
      return queryOne(db, ACCOUNT_BY_LOGIN_ID_QUERY, [loginId]);
    },
    async updatePassword(accountId, changes) {
      return queryOne(db, UPDATE_ACCOUNT_PASSWORD_QUERY, [
        changes.passwordHash,
        changes.mustChangePassword,
        changes.passwordChangedAt,
        accountId,
      ]);
    },
  };
}

module.exports = { createSqlAccountRepository };
