const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

async function createMigrationDirectory(migrations) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "hoscli-migrations-"));
  for (const [name, sql] of Object.entries(migrations)) {
    await writeFile(path.join(directory, name), sql);
  }
  return directory;
}

function createMockPool(appliedVersions = []) {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT version FROM schema_migrations/i.test(sql)) {
        return { rows: appliedVersions.includes(parameters[0]) ? [{ version: parameters[0] }] : [] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  return { calls, pool: { async connect() { return client; } } };
}

test("applies pending migrations in filename order and records each commit", async () => {
  const directory = await createMigrationDirectory({
    "0002_second.sql": "CREATE TABLE second_table (id integer);",
    "0001_first.sql": "CREATE TABLE first_table (id integer);",
    "notes.txt": "ignored",
  });
  const { calls, pool } = createMockPool();

  try {
    const applied = await runPostgresMigrations(pool, directory);

    assert.deepEqual(applied, ["0001_first.sql", "0002_second.sql"]);
    const sql = calls.map((call) => call.sql);
    assert.equal(sql[0], "SELECT pg_advisory_lock(1213427283, 1)");
    assert.ok(sql.indexOf("CREATE TABLE first_table (id integer);") < sql.indexOf("CREATE TABLE second_table (id integer);"));
    assert.equal(sql.filter((statement) => statement === "COMMIT").length, 2);
    assert.deepEqual(calls.filter((call) => /INSERT INTO schema_migrations/i.test(call.sql)).map((call) => call.parameters), [
      ["0001_first.sql"],
      ["0002_second.sql"],
    ]);
    assert.equal(sql.at(-2), "SELECT pg_advisory_unlock(1213427283, 1)");
    assert.equal(sql.at(-1), "RELEASE");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("skips migrations already present in schema_migrations", async () => {
  const directory = await createMigrationDirectory({ "0001_first.sql": "SELECT 1;" });
  const { calls, pool } = createMockPool(["0001_first.sql"]);

  try {
    assert.deepEqual(await runPostgresMigrations(pool, directory), []);
    assert.equal(calls.some((call) => call.sql === "SELECT 1;"), false);
    assert.equal(calls.some((call) => call.sql === "RELEASE"), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rolls back a failed migration and always releases the client", async () => {
  const directory = await createMigrationDirectory({ "0001_broken.sql": "BROKEN SQL;" });
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql === "BROKEN SQL;") throw new Error("migration failed");
      return { rows: [] };
    },
    release() { calls.push("RELEASE"); },
  };

  try {
    await assert.rejects(runPostgresMigrations({ async connect() { return client; } }, directory), /migration failed/);
    assert.equal(calls.includes("ROLLBACK"), true);
    assert.equal(calls.at(-2), "SELECT pg_advisory_unlock(1213427283, 1)");
    assert.equal(calls.at(-1), "RELEASE");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
