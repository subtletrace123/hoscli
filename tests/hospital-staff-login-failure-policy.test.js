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

test("successful hospital staff login resets persisted login failures", async () => {
  const authenticatedAt = new Date("2026-11-03T01:00:00.000Z");
  const account = { id: "staff-1", loginId: "staff", clinicId: "hospital-1", passwordHash: "hash", role: "hospital_staff", status: "active" };
  const state = { consecutiveFailures: 2, restrictionStage: 0, blockedUntil: null, lastFailedAt: new Date("2026-11-03T00:59:00.000Z") };
  const savedStates = [];
  const auditEvents = [];
  await authenticateHospitalStaff({ loginId: "staff", password: "correct" }, {
    accountRepository: { async findByLoginId() { return account; } },
    passwordVerifier: { async verify() { return true; } },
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
