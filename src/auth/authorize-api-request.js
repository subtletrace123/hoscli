const { authorizeScreenAccess } = require("./authorize-screen-access");
const {
  API_TARGET_SCREENS,
  PASSWORD_CHANGE_API,
} = require("./api-access-policy");
const { AuthorizationError } = require("./authorization-error");
const { requireAuthenticatedSession } = require("./require-authenticated-session");
const { SESSION_ACCESS } = require("./session-access");

function authorizeApiRequest(session, api) {
  requireAuthenticatedSession(session);
  const isPasswordChangeOnly =
    session.access === SESSION_ACCESS.PASSWORD_CHANGE_ONLY;
  if (
    (isPasswordChangeOnly && api !== PASSWORD_CHANGE_API) ||
    (api === PASSWORD_CHANGE_API && !isPasswordChangeOnly)
  ) {
    throw new AuthorizationError();
  }
  authorizeScreenAccess(session, API_TARGET_SCREENS[api]);
  return session;
}

module.exports = { authorizeApiRequest };
