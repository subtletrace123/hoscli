const assert = require("node:assert/strict");
const test = require("node:test");

const {
  requirePasswordChangeSession,
} = require("../src/auth/require-password-change-session");

test("password-change-only session is accepted", () => {
  const session = {
    id: "session-1",
    accountId: "clinic-account-1",
    role: "clinic",
    access: "password_change_only",
  };

  assert.equal(requirePasswordChangeSession(session), session);
});

test("regular or missing sessions are rejected", () => {
  for (const session of [
    { id: "session-1", accountId: "clinic-account-1", role: "clinic" },
    { accountId: "clinic-account-1", role: "hospital_staff", access: "password_change_only" },
    { role: "clinic", access: "password_change_only" },
    { accountId: "clinic-account-1", role: "clinic", access: "password_change_only" },
    null,
  ]) {
    assert.throws(
      () => requirePasswordChangeSession(session),
      (error) => error.code === "FORBIDDEN" && error.status === 403,
    );
  }
});
