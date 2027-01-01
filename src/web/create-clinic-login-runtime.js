const { createPasswordHasher } = require("../auth/create-password-hasher");
const { createSqlAccountRepository } = require("../data/create-sql-account-repository");
const { createSqlReservationRepository } = require("../data/create-sql-reservation-repository");
const { createSqlClinicNotificationRepository } = require("../data/create-sql-clinic-notification-repository");
const { createSqlPrintJobRepository } = require("../data/create-sql-print-job-repository");
const { createSqlReservationSlotRepository } = require("../data/create-sql-reservation-slot-repository");
const { createSqlCalendarRepository } = require("../data/create-sql-calendar-repository");
const { createSqlAdminTotpCredentialRepository } = require("../data/create-sql-admin-totp-credential-repository");
const { createSqlHospitalTotpCredentialRepository } = require("../data/create-sql-hospital-totp-credential-repository");
const { createSqlSessionRepository } = require("../data/create-sql-session-repository");
const {
  createSqlAuditEventRepository,
  createSqlLoginFailureStateRepository,
} = require("../data/create-sql-auth-state-repositories");
const { createPostgresPool } = require("../data/create-postgres-pool");
const { createSessionAwareHandler } = require("./create-session-aware-handler");
const { createClinicLoginHandler } = require("./create-clinic-login-handler");
const { createHospitalStaffLoginHandler } = require("./create-hospital-staff-login-handler");
const { createHospitalReservationsHandler } = require("./create-hospital-reservations-handler");
const { createHospitalPrintJobsHandler } = require("./create-hospital-print-jobs-handler");
const { createHospitalReservationSlotsHandler, createClinicReservationSlotsHandler } = require("./create-reservation-slots-handlers");
const { createAdminLoginHandler } = require("./create-admin-login-handler");
const { createClinicReservationsHandler } = require("./create-clinic-reservations-handler");
const { createClinicNotificationsHandler } = require("./create-clinic-notifications-handler");
const { createPasswordChangeHandler } = require("./create-password-change-handler");
const { createSecureSessionId } = require("../auth/create-secure-session-id");
const { createCalendarClosureHandler } = require("./create-calendar-closure-handler");
const { createAdminTotpVerifier } = require("../auth/create-admin-totp-verifier");
const { createTotpVerifier } = require("../auth/create-totp-verifier");

const LOGIN_FAILURE_OBSERVATION_PERIOD_MS = 24 * 60 * 60 * 1000;

function createClinicLoginRuntime(options = {}) {
  const environment = options.environment ?? process.env;
  const createPool = options.createPool ?? createPostgresPool;

  if (
    typeof environment.DATABASE_URL !== "string" ||
    environment.DATABASE_URL.trim() === "" ||
    environment.DATABASE_URL.trimStart().startsWith("@Microsoft.KeyVault(")
  ) {
    return {
      clinicLoginHandler: null,
      hospitalLoginHandler: null,
      hospitalReservationsHandler: null,
      hospitalPrintJobsHandler: null,
      hospitalReservationSlotsHandler: null,
      clinicReservationSlotsHandler: null,
      passwordChangeHandler: null,
      adminLoginHandler: null,
      clinicReservationsHandler: null,
      clinicNotificationsHandler: null,
      adminCalendarClosuresHandler: null,
      async checkDatabase() { return false; },
      async close() {},
    };
  }

  const pool = createPool({ environment });
  const clock = options.clock ?? { now: () => new Date() };
  const accountRepository = createSqlAccountRepository(pool);
  const sessionRepository = createSqlSessionRepository(pool);
  const auditEventRepository = createSqlAuditEventRepository(pool);
  const loginFailureStateRepository = createSqlLoginFailureStateRepository(pool);
  const passwordVerifier = options.passwordVerifier ?? createPasswordHasher();
  const passwordHasher = options.passwordHasher ?? (
    typeof passwordVerifier.hash === "function" ? passwordVerifier : createPasswordHasher()
  );
  const configuredTotpEncryptionKey = options.adminTotpEncryptionKey ?? environment.ADMIN_TOTP_ENCRYPTION_KEY;
  const totpEncryptionKey = typeof configuredTotpEncryptionKey === "string"
    && configuredTotpEncryptionKey.trim() !== ""
    && !configuredTotpEncryptionKey.trimStart().startsWith("@Microsoft.KeyVault(")
    ? configuredTotpEncryptionKey
    : null;
  const configuredHospitalTotpEncryptionKey = options.hospitalTotpEncryptionKey ?? environment.HOSPITAL_TOTP_ENCRYPTION_KEY;
  const hospitalTotpEncryptionKey = typeof configuredHospitalTotpEncryptionKey === "string"
    && configuredHospitalTotpEncryptionKey.trim() !== ""
    && !configuredHospitalTotpEncryptionKey.trimStart().startsWith("@Microsoft.KeyVault(")
    ? configuredHospitalTotpEncryptionKey
    : null;
  const secondFactorVerifier = options.secondFactorVerifier ?? (totpEncryptionKey
    ? createAdminTotpVerifier({
      credentialRepository: createSqlAdminTotpCredentialRepository(pool),
      encryptionKey: totpEncryptionKey,
      clock,
    })
    : undefined);
  const hospitalSecondFactorVerifier = options.hospitalSecondFactorVerifier ?? (hospitalTotpEncryptionKey
    ? createTotpVerifier({
      credentialRepository: createSqlHospitalTotpCredentialRepository(pool),
      encryptionKey: hospitalTotpEncryptionKey,
      clock,
    })
    : undefined);
  const clinicLoginHandler = createClinicLoginHandler({
    accountRepository,
    sessionRepository,
    loginFailureStateRepository,
    auditEventRepository,
    passwordVerifier,
    loginFailureObservationPeriodMs: LOGIN_FAILURE_OBSERVATION_PERIOD_MS,
    clock,
  });
  const hospitalLoginHandler = createHospitalStaffLoginHandler({
    accountRepository,
    sessionRepository,
    loginFailureStateRepository,
    auditEventRepository,
    passwordVerifier,
    secondFactorVerifier: hospitalSecondFactorVerifier,
    loginFailureObservationPeriodMs: LOGIN_FAILURE_OBSERVATION_PERIOD_MS,
    clock,
  });
  const adminLoginHandler = createAdminLoginHandler({
    accountRepository,
    sessionRepository,
    loginFailureStateRepository,
    auditEventRepository,
    passwordVerifier,
    secondFactorVerifier,
    loginFailureObservationPeriodMs: LOGIN_FAILURE_OBSERVATION_PERIOD_MS,
    clock,
  });
  const clinicReservationsHandler = createSessionAwareHandler(
    createClinicReservationsHandler({
      repository: createSqlReservationRepository(pool),
      calendarRepository: createSqlCalendarRepository(pool),
    }),
    { sessionRepository, accountRepository, clock },
  );
  const clinicNotificationsHandler = createSessionAwareHandler(
    createClinicNotificationsHandler({ repository: createSqlClinicNotificationRepository(pool) }),
    { sessionRepository, accountRepository, clock },
  );
  const hospitalReservationsHandler = createSessionAwareHandler(
    createHospitalReservationsHandler({
      repository: createSqlReservationRepository(pool),
      calendarRepository: createSqlCalendarRepository(pool),
      now: () => clock.now(),
    }),
    { sessionRepository, accountRepository, clock },
  );
  const hospitalPrintJobsHandler = createSessionAwareHandler(
    createHospitalPrintJobsHandler({ repository: createSqlPrintJobRepository(pool) }),
    { sessionRepository, accountRepository, clock },
  );
  const reservationSlotRepository = createSqlReservationSlotRepository(pool);
  const hospitalReservationSlotsHandler = createSessionAwareHandler(
    createHospitalReservationSlotsHandler({
      repository: reservationSlotRepository,
      calendarRepository: createSqlCalendarRepository(pool),
      now: () => clock.now(),
    }),
    { sessionRepository, accountRepository, clock },
  );
  const clinicReservationSlotsHandler = createSessionAwareHandler(
    createClinicReservationSlotsHandler({
      repository: reservationSlotRepository,
      calendarRepository: createSqlCalendarRepository(pool),
    }),
    { sessionRepository, accountRepository, clock },
  );
  const passwordChangeHandler = createSessionAwareHandler(
    createPasswordChangeHandler({
      accountRepository,
      passwordHasher,
      sessionRepository,
      sessionIdGenerator: options.sessionIdGenerator ?? createSecureSessionId,
    }),
    { sessionRepository, accountRepository, clock },
  );
  const adminCalendarClosuresHandler = createSessionAwareHandler(
    createCalendarClosureHandler({
      repository: createSqlCalendarRepository(pool),
      now: () => clock.now(),
    }),
    { sessionRepository, accountRepository, clock },
  );

  return {
    clinicLoginHandler,
    hospitalLoginHandler,
    hospitalReservationsHandler,
    hospitalPrintJobsHandler,
    hospitalReservationSlotsHandler,
    clinicReservationSlotsHandler,
    passwordChangeHandler,
    adminLoginHandler,
    clinicReservationsHandler,
    clinicNotificationsHandler,
    adminCalendarClosuresHandler,
    async checkDatabase() {
      await pool.query({ text: "SELECT 1", query_timeout: 5000 });
      return true;
    },
    close: () => pool.end(),
  };
}

module.exports = { createClinicLoginRuntime };
