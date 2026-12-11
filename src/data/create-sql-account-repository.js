const {
  ACCOUNT_BY_LOGIN_ID_QUERY,
  ACCOUNT_BY_ID_QUERY,
  UPDATE_ACCOUNT_PASSWORD_QUERY,
} = require("../auth/account-queries");
const { queryOne } = require("./query-one");

function mapAccountRow(row) {
  if (!row) return null;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
      value,
    ]),
  );
}

function createSqlAccountRepository(db) {
  return {
    async findByLoginId(loginId) {
      return mapAccountRow(await queryOne(db, ACCOUNT_BY_LOGIN_ID_QUERY, [loginId]));
    },
    async findById(accountId) {
      return mapAccountRow(await queryOne(db, ACCOUNT_BY_ID_QUERY, [accountId]));
    },
    async updatePassword(accountId, changes) {
      return mapAccountRow(await queryOne(db, UPDATE_ACCOUNT_PASSWORD_QUERY, [
        changes.passwordHash,
        changes.mustChangePassword,
        changes.passwordChangedAt,
        accountId,
      ]));
    },
  };
}

module.exports = { createSqlAccountRepository };
