const assert = require("node:assert/strict");
const test = require("node:test");
const { createSessionAwareHandler } = require("../src/web/create-session-aware-handler");

const session = {
  id: "session-1",
  accountId: "account-1",
  role: "clinic",
  clinicId: "clinic-1",
  authenticatedAt: new Date("2026-12-11T01:00:00.000Z"),
  expiresAt: new Date("2026-12-11T03:00:00.000Z"),
};
const account = {
  id: "account-1",
  role: "clinic",
  clinicId: "clinic-1",
  status: "active",
  passwordChangedAt: null,
};

function createDependencies(overrides = {}) {
  return {
    sessionRepository: {
      async findById(id) { return id === session.id ? session : null; },
    },
    accountRepository: {
      async findById(id) { return id === account.id ? account : null; },
    },
    clock: { now: () => new Date("2026-12-11T02:00:00.000Z") },
    ...overrides,
  };
}

test("session-aware handler passes the validated database session to the handler", async () => {
  let receivedRequest;
  const wrapped = createSessionAwareHandler(async (request) => {
    receivedRequest = request;
    return { status: 200 };
  }, createDependencies());
  const request = { headers: { cookie: "__Host-session=session-1" }, body: { value: 1 } };

  const response = await wrapped(request);

  assert.deepEqual(response, { status: 200 });
  assert.deepEqual(receivedRequest, { ...request, session });
  assert.equal(request.session, undefined);
});

test("session-aware handler passes null session when the request has no valid cookie", async () => {
  let receivedSession = "not-called";
  const wrapped = createSessionAwareHandler(async (request) => {
    receivedSession = request.session;
  }, createDependencies());

  await wrapped({ headers: {} });

  assert.equal(receivedSession, null);
});

test("session-aware handler propagates database failures instead of treating them as anonymous", async () => {
  let handlerCalled = false;
  const wrapped = createSessionAwareHandler(async () => {
    handlerCalled = true;
  }, createDependencies({
    sessionRepository: { async findById() { throw new Error("database unavailable"); } },
  }));

  await assert.rejects(
    wrapped({ headers: { cookie: "__Host-session=session-1" } }),
    /database unavailable/,
  );
  assert.equal(handlerCalled, false);
});
