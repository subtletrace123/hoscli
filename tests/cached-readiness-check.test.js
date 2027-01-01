const assert = require("node:assert/strict");
const test = require("node:test");

const { createCachedReadinessCheck } = require("../src/web/create-cached-readiness-check");

test("cached readiness check reuses the result until its short cache expires", async () => {
  let now = 100;
  let checks = 0;
  const checkReadiness = createCachedReadinessCheck(async () => {
    checks += 1;
    return checks === 1;
  }, { cacheDurationMs: 50, now: () => now });

  assert.equal(await checkReadiness(), true);
  now += 49;
  assert.equal(await checkReadiness(), true);
  assert.equal(checks, 1);

  now += 1;
  assert.equal(await checkReadiness(), false);
  assert.equal(checks, 2);
});

test("cached readiness check treats a failed dependency check as unavailable", async () => {
  const checkReadiness = createCachedReadinessCheck(async () => {
    throw new Error("database details must not be returned");
  });

  assert.equal(await checkReadiness(), false);
});
