const assert = require("node:assert/strict");
const test = require("node:test");

const { authenticateClinic } = require("../src/auth/authenticate-clinic");
const { changeClinicPassword } = require("../src/auth/change-clinic-password");
const { createInMemoryLoginFixture } = require("../src/in-memory-login-fixture");
const { requireActiveSession } = require("../src/auth/require-active-session");
const { isAccountSessionValid } = require("../src/auth/is-account-session-valid");

test("新セッション保存が失敗した後も新パスワードで再ログインでき旧セッションは使えない", async () => {
  const changedAt = new Date("2026-12-08T01:00:00.000Z");
  const fixture = await createInMemoryLoginFixture({
    account: {
      id: "clinic-account-1",
      loginId: "clinic-login",
      role: "clinic",
      clinicId: "clinic-1",
      status: "active",
      mustChangePassword: true,
    },
    password: "OldPass1!",
    now: new Date("2026-12-08T00:00:00.000Z"),
  });
  const oldSession = {
    id: "password-change-session",
    accountId: "clinic-account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: "password_change_only",
    authenticatedAt: new Date("2026-12-08T00:00:00.000Z"),
    expiresAt: new Date("2026-12-08T04:00:00.000Z"),
  };
  await fixture.sessionRepository.save(oldSession);

  const failingSessionRepository = {
    revoke: fixture.sessionRepository.revoke,
    async save() { throw new Error("session store unavailable"); },
  };
  await assert.rejects(
    changeClinicPassword(
      oldSession,
      "NewPass1!",
      {
        accountRepository: fixture.accountRepository,
        passwordHasher: fixture.dependencies.passwordVerifier,
        sessionRepository: failingSessionRepository,
        sessionIdGenerator: () => "next-session",
      },
      changedAt,
    ),
    /session store unavailable/,
  );

  const revokedOldSession = await fixture.sessionRepository.findById(oldSession.id);
  assert.throws(
    () => requireActiveSession(revokedOldSession, new Date("2026-12-08T01:01:00.000Z")),
    (error) => error.code === "INVALID_CREDENTIALS",
  );

  const loginDependencies = {
    ...fixture.dependencies,
    clock: { now: () => new Date("2026-12-08T01:02:00.000Z") },
    sessionIdGenerator: () => "recovery-session",
  };
  const recoveredSession = await authenticateClinic(
    { loginId: "clinic-login", password: "NewPass1!" },
    loginDependencies,
  );
  assert.equal(recoveredSession.id, "recovery-session");
  await assert.rejects(
    authenticateClinic(
      { loginId: "clinic-login", password: "OldPass1!" },
      loginDependencies,
    ),
    (error) => error.code === "INVALID_CREDENTIALS",
  );
});

test("パスワード更新が失敗したら旧パスワードと旧セッションを維持する", async () => {
  const now = new Date("2026-12-08T01:00:00.000Z");
  const fixture = await createInMemoryLoginFixture({
    account: {
      id: "clinic-account-1",
      loginId: "clinic-login",
      role: "clinic",
      clinicId: "clinic-1",
      status: "active",
      mustChangePassword: true,
    },
    password: "OldPass1!",
    now,
  });
  const oldSession = {
    id: "password-change-session",
    accountId: "clinic-account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: "password_change_only",
    authenticatedAt: new Date("2026-12-08T00:00:00.000Z"),
    expiresAt: new Date("2026-12-08T04:00:00.000Z"),
  };
  await fixture.sessionRepository.save(oldSession);
  let sessionSaveCount = 0;

  await assert.rejects(
    changeClinicPassword(
      oldSession,
      "NewPass1!",
      {
        accountRepository: {
          async updatePassword() { throw new Error("account store unavailable"); },
        },
        passwordHasher: fixture.dependencies.passwordVerifier,
        sessionRepository: {
          revoke: fixture.sessionRepository.revoke,
          async save(session) {
            sessionSaveCount += 1;
            return fixture.sessionRepository.save(session);
          },
        },
        sessionIdGenerator: () => "must-not-be-issued",
      },
      now,
    ),
    /account store unavailable/,
  );

  const stillActiveSession = await fixture.sessionRepository.findById(oldSession.id);
  assert.equal(stillActiveSession.revokedAt, undefined);
  assert.equal(isAccountSessionValid(stillActiveSession, await fixture.accountRepository.findByLoginId("clinic-login")), true);

  const dependencies = {
    ...fixture.dependencies,
    clock: { now: () => now },
    sessionIdGenerator: () => "login-session",
  };
  const oldPasswordSession = await authenticateClinic(
    { loginId: "clinic-login", password: "OldPass1!" },
    dependencies,
  );
  assert.equal(oldPasswordSession.access, "password_change_only");
  await assert.rejects(
    authenticateClinic(
      { loginId: "clinic-login", password: "NewPass1!" },
      dependencies,
    ),
    (error) => error.code === "INVALID_CREDENTIALS",
  );
  assert.equal(sessionSaveCount, 0);
});

test("旧セッション失効に失敗してもアカウント更新日時で旧セッションを無効化する", async () => {
  const changedAt = new Date("2026-12-08T01:00:00.000Z");
  const fixture = await createInMemoryLoginFixture({
    account: {
      id: "clinic-account-1",
      loginId: "clinic-login",
      role: "clinic",
      clinicId: "clinic-1",
      status: "active",
      mustChangePassword: true,
    },
    password: "OldPass1!",
    now: new Date("2026-12-08T00:00:00.000Z"),
  });
  const oldSession = {
    id: "password-change-session",
    accountId: "clinic-account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: "password_change_only",
    authenticatedAt: new Date("2026-12-08T00:00:00.000Z"),
    expiresAt: new Date("2026-12-08T04:00:00.000Z"),
  };
  await fixture.sessionRepository.save(oldSession);

  await assert.rejects(
    changeClinicPassword(
      oldSession,
      "NewPass1!",
      {
        accountRepository: fixture.accountRepository,
        passwordHasher: fixture.dependencies.passwordVerifier,
        sessionRepository: {
          async revoke() { throw new Error("session store unavailable"); },
          async save() { throw new Error("new session must not be saved"); },
        },
        sessionIdGenerator: () => "must-not-be-issued",
      },
      changedAt,
    ),
    /session store unavailable/,
  );

  const account = await fixture.accountRepository.findByLoginId("clinic-login");
  const oldStoredSession = await fixture.sessionRepository.findById(oldSession.id);
  assert.equal(oldStoredSession.revokedAt, undefined);
  assert.equal(isAccountSessionValid(oldStoredSession, account), false);

  const dependencies = {
    ...fixture.dependencies,
    clock: { now: () => new Date("2026-12-08T01:02:00.000Z") },
    sessionIdGenerator: () => "recovery-session",
  };
  const recoverySession = await authenticateClinic(
    { loginId: "clinic-login", password: "NewPass1!" },
    dependencies,
  );
  assert.equal(recoverySession.id, "recovery-session");
  await assert.rejects(
    authenticateClinic(
      { loginId: "clinic-login", password: "OldPass1!" },
      dependencies,
    ),
    (error) => error.code === "INVALID_CREDENTIALS",
  );
});
