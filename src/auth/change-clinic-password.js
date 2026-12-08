const { AuthenticationError } = require("./authentication-error");
const { InvalidPasswordError } = require("./invalid-password-error");
const { isPasswordCompliant } = require("./password-policy");
const { createClinicSession } = require("./create-clinic-session");
const { rotateSessionId } = require("./rotate-session-id");
const {
  requirePasswordChangeSession,
} = require("./require-password-change-session");
const { createPasswordHasher } = require("./create-password-hasher");

async function changeClinicPassword(
  session,
  newPassword,
  {
    accountRepository,
    passwordHasher = createPasswordHasher(),
    sessionRepository,
    sessionIdGenerator,
  },
  changedAt = new Date(),
) {
  requirePasswordChangeSession(session);
  if (!isPasswordCompliant(newPassword)) {
    throw new InvalidPasswordError();
  }

  const passwordHash = await passwordHasher.hash(newPassword);
  const updatedAccount = await accountRepository.updatePassword(session.accountId, {
    passwordHash,
    mustChangePassword: false,
    passwordChangedAt: changedAt,
  });
  if (!updatedAccount) {
    throw new AuthenticationError();
  }
  await sessionRepository.revoke(session.id, changedAt);
  const nextSession = createClinicSession({
    id: rotateSessionId(session.id, sessionIdGenerator),
    account: updatedAccount,
    authenticatedAt: changedAt,
  });
  await sessionRepository.save(nextSession);
  return nextSession;
}

module.exports = { changeClinicPassword };
