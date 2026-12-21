const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPasswordChangeHandler,
} = require("../src/web/create-password-change-handler");

test("password_change API updates the password and returns the new session", async () => {
  const session = {
    id: "session-1",
    accountId: "clinic-account-1",
    role: "clinic",
    access: "password_change_only",
  };
  const nextSession = {
    id: "session-2",
    accountId: "clinic-account-1",
    role: "clinic",
  };
  const received = [];
  const handler = createPasswordChangeHandler({
    changePassword: async (...args) => {
      received.push(args);
      return nextSession;
    },
  });

  const response = await handler({
    session,
    body: { newPassword: "NewPass1!" },
  });

  assert.equal(response.status, 200);
  assert.equal(response.setCookie, "__Host-session=session-2; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.deepEqual(response.body, {});
  assert.deepEqual(received, [[session, "NewPass1!"]]);
});

test("regular clinic sessions cannot invoke the password-change handler", async () => {
  let called = false;
  const handler = createPasswordChangeHandler({
    changePassword: async () => {
      called = true;
    },
  });

  await assert.rejects(
    handler({
      session: { accountId: "clinic-account-1", role: "clinic" },
      body: { newPassword: "NewPass1!" },
    }),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
  assert.equal(called, false);
});

test("handler uses the real password-change service when dependencies are supplied", async () => {
  const session = {
    id: "session-1",
    accountId: "clinic-account-1",
    role: "clinic",
    clinicId: "clinic-1",
    access: "password_change_only",
  };
  const accountRepository = {
    async updatePassword(accountId, changes) {
      return {
        id: accountId,
        role: "clinic",
        clinicId: "clinic-1",
        ...changes,
      };
    },
  };
  const sessionRepository = {
    async revoke() {},
    async save(nextSession) { return nextSession; },
  };

  const handler = createPasswordChangeHandler({
    accountRepository,
    passwordHasher: { async hash() { return "hashed"; } },
    sessionRepository,
    sessionIdGenerator: () => "session-2",
  });

  const response = await handler({ session, body: { newPassword: "NewPass1!" } });
  assert.equal(response.status, 200);
  assert.equal(response.setCookie, "__Host-session=session-2; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.deepEqual(response.body, {});
});

test("invalid new password is reported as a bad request", async () => {
  const handler = createPasswordChangeHandler({
    accountRepository: {
      async updatePassword() { throw new Error("must not update"); },
    },
    passwordHasher: { async hash() { throw new Error("must not hash"); } },
    sessionRepository: { async revoke() {}, async save() {} },
    sessionIdGenerator: () => "session-2",
  });

  await assert.rejects(
    handler({
      session: {
        id: "session-1",
        accountId: "clinic-account-1",
        role: "clinic",
        access: "password_change_only",
      },
      body: { newPassword: "weak" },
    }),
    (error) =>
      error.code === "INVALID_PASSWORD" && error.status === 400,
  );
});

test("missing newPassword is reported as a bad request without persistence", async () => {
  let hashCalled = false;
  let updateCalled = false;
  const handler = createPasswordChangeHandler({
    accountRepository: { async updatePassword() { updateCalled = true; } },
    passwordHasher: { async hash() { hashCalled = true; } },
    sessionRepository: { async revoke() {}, async save() {} },
    sessionIdGenerator: () => "session-2",
  });

  await assert.rejects(
    handler({
      session: {
        id: "session-1",
        accountId: "clinic-account-1",
        role: "clinic",
        access: "password_change_only",
      },
      body: {},
    }),
    (error) => error.code === "INVALID_PASSWORD" && error.status === 400,
  );
  assert.equal(hashCalled, false);
  assert.equal(updateCalled, false);
});
