const assert = require("node:assert/strict");
const test = require("node:test");
const { createClinicLoginHandler } = require("../src/web/create-clinic-login-handler");

test("clinic login handler authenticates the credentials and issues a secure cookie", async () => {
  const calls = [];
  const dependencies = { accountRepository: {}, sessionRepository: {} };
  const session = {
    id: "session-secret",
    role: "clinic",
    access: "password_change_only",
  };
  const handler = createClinicLoginHandler({
    authenticate: async (credentials, receivedDependencies) => {
      calls.push({ credentials, receivedDependencies });
      return session;
    },
    ...dependencies,
  });

  const response = await handler({
    body: { loginId: "clinic-a", password: "Correct1!" },
  });

  assert.deepEqual(calls, [{
    credentials: { loginId: "clinic-a", password: "Correct1!" },
    receivedDependencies: dependencies,
  }]);
  assert.equal(response.status, 200);
  assert.equal(
    response.setCookie,
    "__Host-session=session-secret; Path=/; Secure; HttpOnly; SameSite=Lax",
  );
  assert.deepEqual(response.body, { passwordChangeRequired: true });
  assert.equal(JSON.stringify(response.body).includes(session.id), false);
  assert.equal(response.headers["X-Frame-Options"], "DENY");
});

test("clinic login handler marks ordinary sessions as not requiring a password change", async () => {
  const handler = createClinicLoginHandler({
    authenticate: async () => ({ id: "session-2", access: undefined }),
  });

  const response = await handler({ body: { loginId: "clinic-a", password: "secret" } });

  assert.deepEqual(response.body, { passwordChangeRequired: false });
});

test("clinic login handler does not issue a cookie when authentication fails", async () => {
  const error = new Error("Authentication failed");
  const handler = createClinicLoginHandler({
    authenticate: async () => { throw error; },
  });

  await assert.rejects(handler({ body: { loginId: "clinic-a", password: "wrong" } }), error);
});

test("clinic login handler rejects missing or oversized credentials before authentication", async () => {
  let calls = 0;
  const handler = createClinicLoginHandler({
    authenticate: async () => { calls += 1; return { id: "session-1" }; },
  });

  for (const body of [
    {},
    { loginId: "clinic-a", password: "" },
    { loginId: "x".repeat(255), password: "secret" },
    { loginId: "clinic-a", password: "x".repeat(1025) },
  ]) {
    await assert.rejects(
      handler({ body }),
      (error) => error.status === 400 && error.code === "INVALID_CREDENTIALS_INPUT",
    );
  }
  assert.equal(calls, 0);
});
