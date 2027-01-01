const assert = require("node:assert/strict");
const test = require("node:test");

const { createHospitalStaffLoginHandler } = require("../src/web/create-hospital-staff-login-handler");

test("hospital staff login authenticates credentials and issues a secure session cookie", async () => {
  const calls = [];
  const dependencies = { accountRepository: {}, sessionRepository: {} };
  const handler = createHospitalStaffLoginHandler({
    authenticate: async (credentials, receivedDependencies) => {
      calls.push({ credentials, receivedDependencies });
      return { id: "hospital-session-1", role: "hospital_staff" };
    },
    ...dependencies,
  });

  const response = await handler({ body: { loginId: " hospital-a ", password: "secret", secondFactor: "123456" } });

  assert.deepEqual(calls, [{ credentials: { loginId: "hospital-a", password: "secret", secondFactor: "123456" }, receivedDependencies: dependencies }]);
  assert.equal(response.status, 200);
  assert.equal(response.setCookie, "__Host-session=hospital-session-1; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.deepEqual(response.body, {});
});

test("hospital staff login rejects malformed credentials before authentication", async () => {
  let calls = 0;
  const handler = createHospitalStaffLoginHandler({ authenticate: async () => { calls += 1; return { id: "s" }; } });

  for (const body of [
    {},
    { loginId: "hospital-a", password: "" },
    { loginId: "x".repeat(255), password: "secret", secondFactor: "123456" },
    { loginId: "hospital-a", password: "x".repeat(1025), secondFactor: "123456" },
    { loginId: "hospital-a", password: "secret" },
    { loginId: "hospital-a", password: "secret", secondFactor: "12345" },
    { loginId: "hospital-a", password: "secret", secondFactor: "12345x" },
  ]) {
    await assert.rejects(handler({ body }), (error) => error.status === 400 && error.code === "INVALID_CREDENTIALS_INPUT");
  }
  assert.equal(calls, 0);
});
