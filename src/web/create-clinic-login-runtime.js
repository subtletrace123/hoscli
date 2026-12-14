const { createPasswordHasher } = require("../auth/create-password-hasher");
const { createSqlAccountRepository } = require("../data/create-sql-account-repository");
const { createSqlReservationRepository } = require("../data/create-sql-reservation-repository");
const { createSqlCalendarRepository } = require("../data/create-sql-calendar-repository");
const { createSqlSessionRepository } = require("../data/create-sql-session-repository");
const {
  createSqlAuditEventRepository,
  createSqlLoginFailureStateRepository,
} = require("../data/create-sql-auth-state-repositories");
const { createPostgresPool } = require("../data/create-postgres-pool");
const { createSessionAwareHandler } = require("./create-session-aware-handler");
const { createClinicLoginHandler } = require("./create-clinic-login-handler");
const { createClinicReservationsHandler } = require("./create-clinic-reservations-handler");
const { createCalendarClosureHandler } = require("./create-calendar-closure-handler");

const LOGIN_FAILURE_OBSERVATION_PERIOD_MS = 24 * 60 * 60 * 1000;

function createClinicLoginRuntime(options = {}) {
  const environment = options.environment ?? process.env;
  const createPool = options.createPool ?? createPostgresPool;

  if (
    typeof environment.DATABASE_URL !== "string" ||
    environment.DATABASE_URL.trim() === "" ||
    environment.DATABASE_URL.trimStart().startsWith("@Microsoft.KeyVault(")
  ) {
    return { clinicLoginHandler: null, clinicReservationsHandler: null, adminCalendarClosuresHandler: null, async close() {} };
  }

  const pool = createPool({ environment });
  const clock = options.clock ?? { now: () => new Date() };
  const accountRepository = createSqlAccountRepository(pool);
  const sessionRepository = createSqlSessionRepository(pool);
  const clinicLoginHandler = createClinicLoginHandler({
    accountRepository,
    sessionRepository,
    loginFailureStateRepository: createSqlLoginFailureStateRepository(pool),
    auditEventRepository: createSqlAuditEventRepository(pool),
    passwordVerifier: options.passwordVerifier ?? createPasswordHasher(),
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
  const adminCalendarClosuresHandler = createSessionAwareHandler(
    createCalendarClosureHandler({
      repository: createSqlCalendarRepository(pool),
      now: () => clock.now(),
    }),
    { sessionRepository, accountRepository, clock },
  );

  return {
    clinicLoginHandler,
    clinicReservationsHandler,
    adminCalendarClosuresHandler,
    close: () => pool.end(),
  };
}

module.exports = { createClinicLoginRuntime };
