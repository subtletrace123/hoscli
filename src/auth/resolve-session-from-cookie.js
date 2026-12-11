const { SESSION_COOKIE_NAME } = require("./create-session-cookie");
const { AuthenticationError } = require("./authentication-error");
const { requireSessionForAccount } = require("./require-session-for-account");

function sessionIdFromCookieHeader(cookieHeader) {
  if (typeof cookieHeader !== "string") return null;

  let sessionId = null;
  for (const cookie of cookieHeader.split(";")) {
    const separator = cookie.indexOf("=");
    if (separator < 0 || cookie.slice(0, separator).trim() !== SESSION_COOKIE_NAME) continue;
    if (sessionId !== null) return null;
    sessionId = cookie.slice(separator + 1).trim();
  }

  return sessionId || null;
}

async function resolveSessionFromCookie(request, dependencies) {
  const sessionId = sessionIdFromCookieHeader(request?.headers?.cookie);
  if (!sessionId) return null;

  const session = await dependencies.sessionRepository.findById(sessionId);
  if (!session) return null;
  const account = await dependencies.accountRepository.findById(session.accountId);
  if (!account) return null;

  try {
    if (
      session.role !== account.role ||
      (session.clinicId ?? null) !== (account.clinicId ?? null)
    ) {
      return null;
    }
    return requireSessionForAccount(session, account, dependencies.clock.now());
  } catch (error) {
    if (error instanceof AuthenticationError) return null;
    throw error;
  }
}

module.exports = { resolveSessionFromCookie };
