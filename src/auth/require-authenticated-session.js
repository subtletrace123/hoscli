const { UnauthenticatedError } = require("./authentication-error");

function requireAuthenticatedSession(session) {
  if (
    !session ||
    typeof session.role !== "string" ||
    session.role.trim().length === 0
  ) {
    throw new UnauthenticatedError();
  }
  return session;
}

module.exports = { requireAuthenticatedSession };
