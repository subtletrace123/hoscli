const assert = require("node:assert/strict");
const test = require("node:test");

const { createAdminLoginHandler } = require("../src/web/create-admin-login-handler");

test("admin login authenticates password and second factor and issues a secure cookie", async () => {
  const calls = [];
  const dependencies = { accountRepository: {}, sessionRepository: {}, secondFactorVerifier: {} };
  const handler = createAdminLoginHandler({
    authenticate: async (credentials, receivedDependencies) => {
      calls.push({ credentials, receivedDependencies });
      return { id: "admin-session-secret", role: "admin" };
    },
    ...dependencies,
  });

  const response = await handler({ body: { loginId: " admin-a ", password: "password", secondFactor: "123456" } });

  assert.deepEqual(calls, [{
    credentials: { loginId: "admin-a", password: "password", secondFactor: "123456" },
    receivedDependencies: dependencies,
  }]);
  assert.equal(response.status, 200);
  assert.equal(response.setCookie, "__Host-session=admin-session-secret; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.deepEqual(response.body, {});
  assert.equal(JSON.stringify(response.body).includes("admin-session-secret"), false);
});

test("admin login rejects missing or malformed credentials before authentication", async () => {
  let calls = 0;
  const handler = createAdminLoginHandler({ authenticate: async () => { calls += 1; return { id: "s" }; } });

  for (const body of [
    {},
    { loginId: "admin-a", password: "password" },
    { loginId: "admin-a", password: "password", secondFactor: "12345" },
    { loginId: "admin-a", password: "password", secondFactor: "12345x" },
    { loginId: "admin-a", password: "x".repeat(1025), secondFactor: "123456" },
  ]) {
    await assert.rejects(
      handler({ body }),
      (error) => error.status === 400 && error.code === "INVALID_CREDENTIALS_INPUT",
    );
  }
  assert.equal(calls, 0);
});

test("admin login does not issue a session cookie when authentication fails", async () => {
  const error = new Error("Authentication failed");
  const handler = createAdminLoginHandler({ authenticate: async () => { throw error; } });

  await assert.rejects(handler({ body: { loginId: "admin-a", password: "wrong", secondFactor: "123456" } }), error);
});
