const assert = require("node:assert/strict");
const test = require("node:test");

const {
  authorizeApiRequest,
} = require("../src/auth/authorize-api-request");

test("password-change-only session cannot access the clinic API", () => {
  const session = {
    accountId: "clinic-account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: "password_change_only",
  };

  assert.throws(
    () => authorizeApiRequest(session, "clinic"),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
});

test("password-change-only session can access the password-change API", () => {
  const session = {
    accountId: "clinic-account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: "password_change_only",
  };

  assert.equal(authorizeApiRequest(session, "password_change"), session);
});

test("病院事務セッションは病院APIへのアクセスを許可する", () => {
  const session = { accountId: "staff-1", role: "hospital_staff" };

  assert.equal(authorizeApiRequest(session, "hospital"), session);
});

test("不明なAPI名はロール情報がなくても403で拒否する", () => {
  assert.throws(
    () => authorizeApiRequest({ accountId: "session-1", role: "clinic" }, "unknown"),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
});

test("未指定または空のAPI名は403で拒否する", () => {
  for (const api of [undefined, ""]) {
    assert.throws(
      () => authorizeApiRequest({ accountId: "session-1", role: "clinic" }, api),
      (error) => error.code === "FORBIDDEN" && error.status === 403,
    );
  }
});

test("既知の医院・病院事務・admin APIは対応ロールに許可する", () => {
  const cases = [
    { api: "clinic", role: "clinic", accountId: "clinic-1" },
    { api: "hospital", role: "hospital_staff", accountId: "staff-1" },
    { api: "admin", role: "admin", accountId: "admin-1" },
  ];

  for (const session of cases) {
    assert.equal(authorizeApiRequest(session, session.api), session);
  }
});

test("CLセッションは病院・admin APIへのアクセスを拒否する", () => {
  const session = { accountId: "clinic-1", role: "clinic" };

  assert.throws(
    () => authorizeApiRequest(session, "hospital"),
    (error) => error.code === "FORBIDDEN",
  );
  assert.throws(
    () => authorizeApiRequest(session, "admin"),
    (error) => error.code === "FORBIDDEN",
  );
});

test("adminセッションはadmin APIへのアクセスを許可する", () => {
  const session = { accountId: "admin-1", role: "admin" };

  assert.equal(authorizeApiRequest(session, "admin"), session);
});

test("医院セッションは医院APIへのアクセスを許可する", () => {
  const session = { accountId: "clinic-1", role: "clinic", clinicId: "clinic-1" };

  assert.equal(authorizeApiRequest(session, "clinic"), session);
});

test("未認証セッションは病院APIへのアクセスを拒否する", () => {
  assert.throws(
    () => authorizeApiRequest(null, "hospital"),
    (error) =>
      error.code === "UNAUTHENTICATED" &&
      error.status === 401 &&
      error.message === "Authentication required",
  );
});

test("認証済みでも権限不足は403を返す", () => {
  assert.throws(
    () => authorizeApiRequest({ accountId: "clinic-1", role: "clinic" }, "admin"),
    (error) =>
      error.code === "FORBIDDEN" &&
      error.status === 403 &&
      error.message === "Forbidden",
  );
});
