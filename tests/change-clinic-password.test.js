const assert = require("node:assert/strict");
const test = require("node:test");

const {
  changeClinicPassword,
} = require("../src/auth/change-clinic-password");
const { createPasswordHasher } = require("../src/auth/create-password-hasher");

test("専用セッションの医院パスワードを更新し初期変更要求を解除する", async () => {
  const session = {
    id: "session-1",
    accountId: "clinic-account-1",
    role: "clinic",
    access: "password_change_only",
  };
  const calls = [];
  const revoked = [];
  const saved = [];
  const accountRepository = {
    async updatePassword(accountId, changes) {
      calls.push({ accountId, changes });
      return {
        id: accountId,
        role: "clinic",
        clinicId: "clinic-1",
        ...changes,
      };
    },
  };
  const passwordHasher = {
    async hash(password) {
      assert.equal(password, "NewPass1!");
      return "hashed-new-password";
    },
  };
  const sessionRepository = {
    async revoke(sessionId, revokedAt) {
      revoked.push({ sessionId, revokedAt });
    },
    async save(nextSession) {
      saved.push(nextSession);
    },
  };
  const changedAt = new Date("2026-11-29T12:00:00.000Z");

  const result = await changeClinicPassword(
    session,
    "NewPass1!",
    {
      accountRepository,
      passwordHasher,
      sessionRepository,
      sessionIdGenerator: () => "session-2",
    },
    changedAt,
  );

  assert.equal(result.id, "session-2");
  assert.equal(result.accountId, "clinic-account-1");
  assert.equal(result.access, undefined);
  assert.deepEqual(calls, [{
    accountId: "clinic-account-1",
    changes: {
      passwordHash: "hashed-new-password",
      mustChangePassword: false,
      passwordChangedAt: changedAt,
    },
  }]);
  assert.deepEqual(revoked, [{ sessionId: "session-1", revokedAt: changedAt }]);
  assert.deepEqual(saved, [result]);
});

test("ポリシー違反の新パスワードは保存しない", async () => {
  let hashCalled = false;
  let updateCalled = false;

  await assert.rejects(
    changeClinicPassword(
      {
        id: "session-1",
        accountId: "clinic-account-1",
        role: "clinic",
        access: "password_change_only",
      },
      "weak",
      {
        accountRepository: {
          async updatePassword() {
            updateCalled = true;
          },
        },
        passwordHasher: {
          async hash() {
            hashCalled = true;
          },
        },
      },
    ),
    (error) => error.code === "INVALID_PASSWORD",
  );

  assert.equal(hashCalled, false);
  assert.equal(updateCalled, false);
});

test("パスワード変更後に通常の医院セッションを再発行する", async () => {
  const saved = [];
  const result = await changeClinicPassword(
    {
      id: "session-1",
      accountId: "clinic-account-1",
      role: "clinic",
      clinicId: "clinic-1",
      access: "password_change_only",
    },
    "NewPass1!",
    {
      accountRepository: {
        async updatePassword(accountId, changes) {
          return {
            id: accountId,
            role: "clinic",
            clinicId: "clinic-1",
            ...changes,
          };
        },
      },
      passwordHasher: { async hash() { return "hashed-new-password"; } },
      sessionRepository: {
        async revoke() {},
        async save(session) { saved.push(session); },
      },
      sessionIdGenerator: () => "session-2",
    },
    new Date("2026-11-29T12:00:00.000Z"),
  );

  assert.equal(result.id, "session-2");
  assert.equal(result.access, undefined);
  assert.deepEqual(saved, [result]);
});

test("アカウント更新対象がなければセッションを変更しない", async () => {
  let revoked = false;
  let saved = false;

  await assert.rejects(
    changeClinicPassword(
      {
        id: "session-1",
        accountId: "missing-account",
        role: "clinic",
        access: "password_change_only",
      },
      "NewPass1!",
      {
        accountRepository: { async updatePassword() { return null; } },
        passwordHasher: { async hash() { return "hashed"; } },
        sessionRepository: {
          async revoke() { revoked = true; },
          async save() { saved = true; },
        },
        sessionIdGenerator: () => "session-2",
      },
    ),
    (error) => error.code === "INVALID_CREDENTIALS" && error.status === 401,
  );

  assert.equal(revoked, false);
  assert.equal(saved, false);
});

test("passwordHasher未指定でも更新済みハッシュを通常ログインで検証できる", async () => {
  const stored = [];
  const result = await changeClinicPassword(
    {
      id: "session-1",
      accountId: "clinic-account-1",
      role: "clinic",
      access: "password_change_only",
    },
    "NewPass1!",
    {
      accountRepository: {
        async updatePassword(accountId, changes) {
          stored.push(changes.passwordHash);
          return { id: accountId, role: "clinic", clinicId: "clinic-1", ...changes };
        },
      },
      sessionRepository: { async revoke() {}, async save() {} },
      sessionIdGenerator: () => "session-2",
    },
    new Date("2026-11-29T12:00:00.000Z"),
  );

  assert.equal(result.id, "session-2");
  assert.match(stored[0], /^scrypt\$/);
  assert.equal(await createPasswordHasher().verify("NewPass1!", stored[0]), true);
});

test("旧セッションの失効に失敗したら新セッションを発行しない", async () => {
  let saved = false;
  await assert.rejects(
    changeClinicPassword(
      {
        id: "session-1",
        accountId: "clinic-account-1",
        role: "clinic",
        access: "password_change_only",
      },
      "NewPass1!",
      {
        accountRepository: {
          async updatePassword(accountId, changes) {
            return { id: accountId, role: "clinic", clinicId: "clinic-1", ...changes };
          },
        },
        passwordHasher: { async hash() { return "hashed"; } },
        sessionRepository: {
          async revoke() { throw new Error("session store unavailable"); },
          async save() { saved = true; },
        },
        sessionIdGenerator: () => "session-2",
      },
    ),
    /session store unavailable/,
  );
  assert.equal(saved, false);
});

test("新セッション保存に失敗したら旧セッションは失効済みのまま", async () => {
  let revoked = false;
  await assert.rejects(
    changeClinicPassword(
      {
        id: "session-1",
        accountId: "clinic-account-1",
        role: "clinic",
        access: "password_change_only",
      },
      "NewPass1!",
      {
        accountRepository: {
          async updatePassword(accountId, changes) {
            return { id: accountId, role: "clinic", clinicId: "clinic-1", ...changes };
          },
        },
        passwordHasher: { async hash() { return "hashed"; } },
        sessionRepository: {
          async revoke() { revoked = true; },
          async save() { throw new Error("session store unavailable"); },
        },
        sessionIdGenerator: () => "session-2",
      },
    ),
    /session store unavailable/,
  );
  assert.equal(revoked, true);
});
