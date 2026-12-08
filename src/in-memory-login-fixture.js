const {
  createInMemoryAccountRepository,
  createInMemorySessionRepository,
  createInMemoryAuditEventRepository,
} = require("./in-memory-repositories");
const {
  createInMemoryLoginFailureStateRepository,
} = require("./in-memory-login-failure-state-repository");
const { createPasswordHasher } = require("./auth/create-password-hasher");

async function createInMemoryLoginFixture({ account, password, now }) {
  const accountRepository = createInMemoryAccountRepository();
  const sessionRepository = createInMemorySessionRepository();
  const auditEventRepository = createInMemoryAuditEventRepository();
  const loginFailureStateRepository =
    createInMemoryLoginFailureStateRepository();
  const passwordHasher = createPasswordHasher();
  const passwordHash = await passwordHasher.hash(password);

  await accountRepository.save({ ...account, passwordHash });

  return {
    accountRepository,
    sessionRepository,
    auditEventRepository,
    dependencies: {
      accountRepository,
      passwordVerifier: passwordHasher,
      sessionRepository,
      auditEventRepository,
      loginFailureStateRepository,
      clock: { now: () => now },
      sessionIdGenerator: () => "integration-session-1",
    },
  };
}

module.exports = { createInMemoryLoginFixture };
