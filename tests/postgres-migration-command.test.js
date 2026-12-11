const assert = require("node:assert/strict");
const test = require("node:test");

const { runMigrationsCommand } = require("../scripts/migrate");

test("migration command creates a pool, runs migrations, and closes the pool", async () => {
  const calls = [];
  const pool = { async end() { calls.push("end"); } };

  const applied = await runMigrationsCommand({
    createPool() {
      calls.push("createPool");
      return pool;
    },
    async runMigrations(receivedPool, directory) {
      calls.push(["migrate", receivedPool, directory]);
      return ["0001_initial_schema.sql"];
    },
  });

  assert.deepEqual(applied, ["0001_initial_schema.sql"]);
  assert.deepEqual(calls.map((call) => Array.isArray(call) ? call[0] : call), ["createPool", "migrate", "end"]);
  assert.match(calls[1][2], /migrations$/);
});

test("migration command closes the pool when a migration fails", async () => {
  let closed = false;
  await assert.rejects(
    runMigrationsCommand({
      createPool: () => ({ async end() { closed = true; } }),
      async runMigrations() { throw new Error("failed"); },
    }),
    /failed/,
  );
  assert.equal(closed, true);
});
