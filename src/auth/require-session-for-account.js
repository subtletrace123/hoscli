const { AuthenticationError } = require("./authentication-error");
const { requireActiveSession } = require("./require-active-session");
const { isAccountSessionValid } = require("./is-account-session-valid");

function hasMatchingAccountId(session, account) {
  return session.accountId !== undefined && session.accountId === account?.id;
}

function requireSessionForAccount(session, account, at) {
  requireActiveSession(session, at);
  if (!hasMatchingAccountId(session, account)) {
    throw new AuthenticationError();
  }
  if (!isAccountSessionValid(session, account)) {
    throw new AuthenticationError();
  }
  return session;
}

module.exports = { requireSessionForAccount };
