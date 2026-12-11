const ACCOUNT_BY_LOGIN_ID_QUERY =
  "SELECT * FROM accounts WHERE login_id = $1";
const ACCOUNT_BY_ID_QUERY = "SELECT * FROM accounts WHERE id = $1";
const UPDATE_ACCOUNT_PASSWORD_QUERY =
  "UPDATE accounts SET password_hash = $1, must_change_password = $2, password_changed_at = $3 WHERE id = $4 RETURNING *";

module.exports = {
  ACCOUNT_BY_LOGIN_ID_QUERY,
  ACCOUNT_BY_ID_QUERY,
  UPDATE_ACCOUNT_PASSWORD_QUERY,
};
