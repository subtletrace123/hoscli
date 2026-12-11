const { createPasswordHasher } = require("../auth/create-password-hasher");
const { createSqlAccountRepository } = require("../data/create-sql-account-repository");
const { createSqlSessionRepository } = require("../data/create-sql-session-repository");
const { createPostgresPool } = require("../data/create-postgres-pool");
const {
  createInMemoryAuditEventRepository,
} = require("../in-memory-repositories");
const {
  createInMemoryLoginFailureStateRepository,
} = require("../in-memory-login-failure-state-repository");
const { createClinicLoginHandler } = require("./create-clinic-login-handler");

const LOGIN_FAILURE_OBSERVATION_PERIOD_MS = 24 * 60 * 60 * 1000;

function createClinicLoginRuntime(options = {}) {
  const environment = options.environment ?? process.env;
  const createPool = options.createPool ?? createPostgresPool;

  if (environment.NODE_ENV === "production") {
    throw new Error("Production requires durable login failure and audit repositories");
  }

  if (typeof environment.DATABASE_URL !== "string" || environment.DATABASE_URL.trim() === "") {
    return { clinicLoginHandler: null, async close() {} };
  }

  const pool = createPool({ environment });
  const clock = { now: () => new Date() };
  const clinicLoginHandler = createClinicLoginHandler({
    accountRepository: createSqlAccountRepository(pool),
    sessionRepository: createSqlSessionRepository(pool),
    loginFailureStateRepository: createInMemoryLoginFailureStateRepository(),
    auditEventRepository: createInMemoryAuditEventRepository(),
    passwordVerifier: createPasswordHasher(),
    loginFailureObservationPeriodMs: LOGIN_FAILURE_OBSERVATION_PERIOD_MS,
    clock,
  });

  return {
    clinicLoginHandler,
    close: () => pool.end(),
  };
}

module.exports = { createClinicLoginRuntime };
