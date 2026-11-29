const { AuthorizationError } = require("./authorization-error");
const { SCREEN_ROLES } = require("./screen-access-policy");

function authorizeScreenAccess(session, screen) {
  const requiredRole = SCREEN_ROLES[screen];
  if (!requiredRole || session?.role !== requiredRole) {
    throw new AuthorizationError();
  }
  return true;
}

module.exports = { authorizeScreenAccess };
