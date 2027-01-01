const assert = require("node:assert/strict");
const test = require("node:test");
const { authenticateHospitalStaff } = require("../src/auth/authenticate-hospital-staff");

test("hospital staff wrong password increments persisted login failures", async () => {
  const failedAt = new Date("2026-11-03T01:00:00.000Z");
  const account = { id: "staff-1", loginId: "staff", clinicId: "hospital-1", passwordHash: "hash", role: "hospital_staff", status: "active" };
  const registered = [];
  await assert.rejects(authenticateHospitalStaff({ loginId: "staff", password: "wrong" }, {
    accountRepository: { async findByLoginId() { return account; } },
    passwordVerifier: { async verify() { return false; } },
    sessionRepository: { async save() {} },
    loginFailureStateRepository: {
      async findByAccountId() { return { consecutiveFailures: 0, restrictionStage: 0, blockedUntil: null, lastFailedAt: null }; },
      async registerFailure(...args) {
        registered.push(args);
        return {
          previousState: { consecutiveFailures: 0, restrictionStage: 0 },
          state: { consecutiveFailures: 1, restrictionStage: 0 },
        };
      },
      async save() {},
    },
    auditEventRepository: { async save() {} },
    loginFailureObservationPeriodMs: 86400000,
    clock: { now: () => failedAt },
    sessionIdGenerator: () => "session-1",
  }), (error) => error.code === "INVALID_CREDENTIALS");
  assert.deepEqual(registered, [["staff-1", failedAt, 86400000]]);
});

test("successful hospital staff login verifies TOTP, resets persisted failures, and records success", async () => {
  const authenticatedAt = new Date("2026-11-03T01:00:00.000Z");
  const account = { id: "staff-1", loginId: "staff", clinicId: "hospital-1", passwordHash: "hash", role: "hospital_staff", status: "active" };
  const state = { consecutiveFailures: 2, restrictionStage: 0, blockedUntil: null, lastFailedAt: new Date("2026-11-03T00:59:00.000Z") };
  const savedStates = [];
  const auditEvents = [];
  await authenticateHospitalStaff({ loginId: "staff", password: "correct", secondFactor: "123456" }, {
    accountRepository: { async findByLoginId() { return account; } },
    passwordVerifier: { async verify() { return true; } },
    secondFactorVerifier: { async verify(code, receivedAccount) { return code === "123456" && receivedAccount === account; } },
    sessionRepository: { async save() {} },
    loginFailureStateRepository: {
      async findByAccountId() { return state; },
      async save(...args) { savedStates.push(args); },
    },
    auditEventRepository: { async save(event) { auditEvents.push(event); } },
    clock: { now: () => authenticatedAt },
    sessionIdGenerator: () => "session-1",
  });
  assert.deepEqual(savedStates, [["staff-1", { consecutiveFailures: 0, restrictionStage: 0, blockedUntil: null, lastFailedAt: null }]]);
  assert.deepEqual(auditEvents, [{
    eventType: "login_succeeded",
    clinicId: "hospital-1",
    accountId: "staff-1",
    createdAt: authenticatedAt,
  }]);
});

test("invalid hospital staff TOTP rejects the login and increments the account failure state", async () => {
  const account = { id: "staff-1", loginId: "staff", clinicId: "hospital-1", passwordHash: "hash", role: "hospital_staff", status: "active" };
  let sessionSaved = false;
  let failureCount = 0;
  await assert.rejects(authenticateHospitalStaff({
    loginId: "staff",
    password: "correct",
    secondFactor: "000000",
  }, {
    accountRepository: { async findByLoginId() { return account; } },
    passwordVerifier: { async verify() { return true; } },
    secondFactorVerifier: { async verify() { return false; } },
    sessionRepository: { async save() { sessionSaved = true; } },
    loginFailureStateRepository: {
      async findByAccountId() { return null; },
      async registerFailure() {
        failureCount += 1;
        return { previousState: { consecutiveFailures: 0, restrictionStage: 0 }, state: { consecutiveFailures: 1, restrictionStage: 0 } };
      },
    },
    auditEventRepository: { async save() {} },
    loginFailureObservationPeriodMs: 86400000,
    clock: { now: () => new Date("2026-11-03T01:00:00.000Z") },
    sessionIdGenerator: () => "session-1",
  }), (error) => error.code === "INVALID_CREDENTIALS");

  assert.equal(sessionSaved, false);
  assert.equal(failureCount, 1);
});

test("hospital staff login fails closed when the TOTP verifier is not configured", async () => {
  let sessionSaved = false;
  await assert.rejects(authenticateHospitalStaff({
    loginId: "staff",
    password: "correct",
    secondFactor: "123456",
  }, {
    accountRepository: { async findByLoginId() { return { id: "staff-1", loginId: "staff", role: "hospital_staff", status: "active", passwordHash: "hash" }; } },
    passwordVerifier: { async verify() { return true; } },
    sessionRepository: { async save() { sessionSaved = true; } },
    auditEventRepository: { async save() {} },
    clock: { now: () => new Date("2026-11-03T01:00:00.000Z") },
    sessionIdGenerator: () => "session-1",
  }), (error) => error.code === "INVALID_CREDENTIALS");

  assert.equal(sessionSaved, false);
});
