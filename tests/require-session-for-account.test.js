const assert = require("node:assert/strict");
const test = require("node:test");

const {
  requireSessionForAccount,
} = require("../src/auth/require-session-for-account");

function session() {
  return {
    id: "session-1",
    accountId: "account-1",
    authenticatedAt: new Date("2026-11-03T01:00:00.000Z"),
    expiresAt: new Date("2026-11-03T05:00:00.000Z"),
  };
}

test("session.accountId missing returns 401", () => {
  assert.throws(
    () =>
      requireSessionForAccount(
        { ...session(), accountId: undefined },
        { id: "account-1", status: "active" },
        new Date("2026-11-03T02:00:00.000Z"),
      ),
    (error) => error.code === "INVALID_CREDENTIALS" && error.status === 401,
  );
});

test("account.id missing returns 401", () => {
  assert.throws(
    () =>
      requireSessionForAccount(
        session(),
        { id: undefined, status: "active" },
        new Date("2026-11-03T02:00:00.000Z"),
      ),
    (error) => error.code === "INVALID_CREDENTIALS" && error.status === 401,
  );
});

test("matching account IDs remain authorized", () => {
  const currentSession = { ...session(), role: "clinic" };

  assert.equal(
    requireSessionForAccount(
      currentSession,
      { id: "account-1", status: "active", role: "clinic" },
      new Date("2026-11-03T02:00:00.000Z"),
    ),
    currentSession,
  );
});

test("停止されたアカウントの既存セッションを拒否する", () => {
  assert.throws(
    () => requireSessionForAccount(
      session(),
      { id: "account-1", status: "suspended" },
      new Date("2026-11-03T02:00:00.000Z"),
    ),
    (error) => error.code === "INVALID_CREDENTIALS" && error.status === 401,
  );
});

test("パスワード変更前に発行されたセッションを拒否する", () => {
  assert.throws(
    () => requireSessionForAccount(
      session(),
      {
        id: "account-1",
        status: "active",
        passwordChangedAt: new Date("2026-11-03T01:30:00.000Z"),
      },
      new Date("2026-11-03T02:00:00.000Z"),
    ),
    (error) => error.code === "INVALID_CREDENTIALS" && error.status === 401,
  );
});

test("有効なアカウントの有効なセッションを返す", () => {
  const currentSession = session();
  assert.equal(
    requireSessionForAccount(
      currentSession,
      { id: "account-1", status: "active" },
      new Date("2026-11-03T02:00:00.000Z"),
    ),
    currentSession,
  );
});

test("セッションとアカウントIDが異なる場合は認証エラーにする", () => {
  assert.throws(
    () =>
      requireSessionForAccount(
        session(),
        { id: "account-2", status: "active" },
        new Date("2026-11-03T02:00:00.000Z"),
      ),
    (error) => error.code === "INVALID_CREDENTIALS",
  );
});

test("セッションまたはアカウントのIDが未指定なら認証エラーにする", () => {
  for (const [currentSession, account] of [
    [{ ...session(), accountId: undefined }, { id: "account-1", status: "active" }],
    [session(), { id: undefined, status: "active" }],
  ]) {
    assert.throws(
      () =>
        requireSessionForAccount(
          currentSession,
          account,
          new Date("2026-11-03T02:00:00.000Z"),
        ),
      (error) => error.code === "INVALID_CREDENTIALS",
    );
  }
});
