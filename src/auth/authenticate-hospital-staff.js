const { createHospitalStaffSession } = require("./create-hospital-staff-session");
const { requireAccount } = require("./require-account");
const { AuthenticationError } = require("./authentication-error");
const { isActiveAccount } = require("./is-active-account");
const { requireAccountRole } = require("./require-account-role");
const { ensureLoginNotRestricted } = require("./ensure-login-not-restricted");
const { rejectLogin } = require("./reject-login");
const { rejectInvalidPassword } = require("./reject-invalid-password");
const { resetStoredLoginFailure } = require("./reset-stored-login-failure");
const { recordLoginEvent } = require("./record-login-event");
const { createSecureSessionId } = require("./create-secure-session-id");
const { createPasswordHasher } = require("./create-password-hasher");

async function authenticateHospitalStaff(credentials, dependencies) {
  const {
    accountRepository,
    passwordVerifier = createPasswordHasher(),
    secondFactorVerifier,
    sessionRepository,
    auditEventRepository,
    loginFailureStateRepository,
    loginFailureObservationPeriodMs,
    clock,
    sessionIdGenerator = createSecureSessionId,
  } = dependencies;

  const account = requireAccount(
    await accountRepository.findByLoginId(credentials.loginId),
  );
  if (!isActiveAccount(account)) {
    throw new AuthenticationError();
  }
  const failureState = await ensureLoginNotRestricted({
    accountId: account.id,
    loginFailureStateRepository,
    at: clock.now(),
  });
  requireAccountRole(account, "hospital_staff");

  const passwordIsValid = await passwordVerifier.verify(
    credentials.password,
    account.passwordHash,
  );
  const secondFactorIsValid = passwordIsValid &&
    typeof secondFactorVerifier?.verify === "function" &&
    await secondFactorVerifier.verify(credentials.secondFactor, account);

  if (!secondFactorIsValid) {
    if (loginFailureStateRepository) {
      return rejectInvalidPassword(
        {
          account,
          failedAt: clock.now(),
          observationPeriodMs: loginFailureObservationPeriodMs,
        },
        { auditEventRepository, loginFailureStateRepository },
      );
    }
    return rejectLogin({
      account,
      createdAt: clock.now(),
      auditEventRepository,
    });
  }

  const session = createHospitalStaffSession({
    id: sessionIdGenerator(),
    account,
    authenticatedAt: clock.now(),
  });

  await sessionRepository.save(session);
  if (
    failureState !== null &&
    failureState !== undefined &&
    loginFailureStateRepository
  ) {
    await resetStoredLoginFailure({
      accountId: account.id,
      state: failureState,
      loginFailureStateRepository,
    });
  }
  if (auditEventRepository) {
    await recordLoginEvent({
      account,
      createdAt: session.authenticatedAt,
      eventType: "login_succeeded",
      auditEventRepository,
    });
  }
  return session;
}

module.exports = { authenticateHospitalStaff };
