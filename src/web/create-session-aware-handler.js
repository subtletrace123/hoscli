const { resolveSessionFromCookie } = require("../auth/resolve-session-from-cookie");

function createSessionAwareHandler(handler, dependencies) {
  return async function sessionAwareHandler(request) {
    const session = await resolveSessionFromCookie(request, dependencies);
    return handler({ ...request, session });
  };
}

module.exports = { createSessionAwareHandler };
