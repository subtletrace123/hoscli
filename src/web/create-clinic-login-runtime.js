const { createPasswordHasher } = require("../auth/create-password-hasher");
const { createSqlAccountRepository } = require("../data/create-sql-account-repository");
const { createSqlSessionRepository } = require("../data/create-sql-session-repository");
const {
  createSqlAuditEventRepository,
  createSqlLoginFailureStateRepository,
} = require("../data/create-sql-auth-state-repositories");
const { createPostgresPool } = require("../data/create-postgres-pool");
const { createClinicLoginHandler } = require("./create-clinic-login-handler");

const LOGIN_FAILURE_OBSERVATION_PERIOD_MS = 24 * 60 * 60 * 1000;

function createClinicLoginRuntime(options = {}) {
  const environment = options.environment ?? process.env;
  const createPool = options.createPool ?? createPostgresPool;

  if (
    typeof environment.DATABASE_URL !== "string" ||
    environment.DATABASE_URL.trim() === "" ||
    environment.DATABASE_URL.trimStart().startsWith("@Microsoft.KeyVault(")
  ) {
    return { clinicLoginHandler: null, async close() {} };
  }

  const pool = createPool({ environment });
  const clock = { now: () => new Date() };
  const clinicLoginHandler = createClinicLoginHandler({
    accountRepository: createSqlAccountRepository(pool),
    sessionRepository: createSqlSessionRepository(pool),
    loginFailureStateRepository: createSqlLoginFailureStateRepository(pool),
    auditEventRepository: createSqlAuditEventRepository(pool),
    passwordVerifier: options.passwordVerifier ?? createPasswordHasher(),
    loginFailureObservationPeriodMs: LOGIN_FAILURE_OBSERVATION_PERIOD_MS,
    clock,
  });

  return {
    clinicLoginHandler,
    close: () => pool.end(),
  };
}

module.exports = { createClinicLoginRuntime };
