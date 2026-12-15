const { AuthenticationError } = require("./authentication-error");
const {
  createAdminLoginAuditEvent,
} = require("./create-admin-login-audit-event");
const { registerLoginFailure } = require("./register-login-failure");

async function rejectAdminLogin({
  account,
  createdAt,
  auditEventRepository,
  loginFailureStateRepository,
  observationPeriodMs,
  failureReason,
}) {
  if (loginFailureStateRepository) {
    await registerLoginFailure(
      {
        accountId: account.id,
        clinicId: account.clinicId,
        failedAt: createdAt,
        observationPeriodMs,
      },
      { auditEventRepository, loginFailureStateRepository },
    );
  }
  await auditEventRepository.save(
    createAdminLoginAuditEvent({
      eventType: "admin_login_failed",
      accountId: account.id,
      createdAt,
      failureReason,
    }),
  );
  throw new AuthenticationError();
}

module.exports = { rejectAdminLogin };
