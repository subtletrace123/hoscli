const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveSessionFromCookie } = require("../src/auth/resolve-session-from-cookie");

const at = new Date("2026-12-11T02:00:00.000Z");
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
  const calls = [];
  return {
    calls,
    dependencies: {
      sessionRepository: {
        async findById(id) { calls.push(["findSession", id]); return session; },
      },
      accountRepository: {
        async findById(id) { calls.push(["findAccount", id]); return account; },
      },
      clock: { now: () => at },
      ...overrides,
    },
  };
}

test("resolves the session cookie against stored session and current account", async () => {
  const { calls, dependencies } = createDependencies();

  const resolved = await resolveSessionFromCookie(
    { headers: { cookie: "theme=dark; __Host-session=session-1" } },
    dependencies,
  );

  assert.equal(resolved, session);
  assert.deepEqual(calls, [["findSession", "session-1"], ["findAccount", "account-1"]]);
});

test("returns null without database access when the session cookie is absent or ambiguous", async () => {
  const { calls, dependencies } = createDependencies();

  assert.equal(await resolveSessionFromCookie({ headers: {} }, dependencies), null);
  assert.equal(
    await resolveSessionFromCookie(
      { headers: { cookie: "__Host-session=first; __Host-session=second" } },
      dependencies,
    ),
    null,
  );
  assert.deepEqual(calls, []);
});

test("returns null for missing session, missing account, inactive session, or invalid account", async (t) => {
  const cases = [
    ["missing session", { sessionRepository: { async findById() { return null; } } }],
    ["missing account", { accountRepository: { async findById() { return null; } } }],
    ["revoked session", { sessionRepository: { async findById() { return { ...session, revokedAt: at }; } } }],
    ["expired session", { sessionRepository: { async findById() { return { ...session, expiresAt: at }; } } }],
    ["suspended account", { accountRepository: { async findById() { return { ...account, status: "suspended" }; } } }],
    ["password changed after authentication", { accountRepository: { async findById() { return { ...account, passwordChangedAt: new Date("2026-12-11T01:30:00.000Z") }; } } }],
    ["account role changed", { accountRepository: { async findById() { return { ...account, role: "hospital_staff" }; } } }],
    ["clinic association changed", { accountRepository: { async findById() { return { ...account, clinicId: "clinic-2" }; } } }],
  ];

  for (const [name, overrides] of cases) {
    await t.test(name, async () => {
      const { dependencies } = createDependencies(overrides);
      assert.equal(
        await resolveSessionFromCookie(
          { headers: { cookie: "__Host-session=session-1" } },
          dependencies,
        ),
        null,
      );
    });
  }
});

test("does not disguise repository failures as an unauthenticated session", async () => {
  const { dependencies } = createDependencies({
    sessionRepository: { async findById() { throw new Error("database unavailable"); } },
  });

  await assert.rejects(
    resolveSessionFromCookie(
      { headers: { cookie: "__Host-session=session-1" } },
      dependencies,
    ),
    /database unavailable/,
  );
});
