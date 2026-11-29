const { AuthorizationError } = require("./authorization-error");
const { SESSION_ACCESS } = require("./session-access");

function requirePasswordChangeSession(session) {
  const isPasswordChangeSession =
    session?.access === SESSION_ACCESS.PASSWORD_CHANGE_ONLY &&
    session.role === "clinic" &&
    typeof session.id === "string" &&
    session.id.length > 0 &&
    typeof session.accountId === "string" &&
    session.accountId.length > 0;

  if (!isPasswordChangeSession) {
    throw new AuthorizationError();
  }
  return session;
}

module.exports = { requirePasswordChangeSession };
