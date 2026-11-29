const { AuthorizationError } = require("./authorization-error");
const {
  SCREEN_ROLES,
  PASSWORD_CHANGE_SCREEN,
} = require("./screen-access-policy");
const { SESSION_ACCESS } = require("./session-access");

function authorizeScreenAccess(session, screen) {
  const requiredRole = SCREEN_ROLES[screen];
  if (
    !requiredRole ||
    session?.role !== requiredRole ||
    (session?.access === SESSION_ACCESS.PASSWORD_CHANGE_ONLY &&
      screen !== PASSWORD_CHANGE_SCREEN)
  ) {
    throw new AuthorizationError();
  }
  return true;
}

module.exports = { authorizeScreenAccess };
