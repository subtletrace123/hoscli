const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");
const { prepareTestDatabase } = require("../scripts/prepare-test-database");

test("CI runs database integration tests against PostgreSQL 16 including RLS", async () => {
  const workflow = await readFile(".github/workflows/tests.yml", "utf8");
  const rlsIntegrationTest = await readFile("tests/postgres-rls.integration.test.js", "utf8");

  assert.match(workflow, /image:\s*postgres:16/);
  assert.match(workflow, /DATABASE_URL:\s*postgres:\/\/postgres:/);
  assert.match(workflow, /TEST_DATABASE_RLS_URL:\s*postgres:\/\/postgres:/);
  assert.match(workflow, /PGSSLMODE:\s*disable/);
  assert.match(workflow, /node scripts\/prepare-test-database\.js/);
  assert.match(workflow, /npm test/);
  assert.match(rlsIntegrationTest, /sslMode:\s*process\.env\.PGSSLMODE\s*\?\?\s*"require"/);
});

test("test database preparation creates the application RLS role when missing", async () => {
  const calls = [];
  class FakeClient {
    constructor(options) { calls.push(["construct", options]); }
    async connect() { calls.push(["connect"]); }
    async query(sql) {
      calls.push(["query", sql]);
      return { rows: [] };
    }
    async end() { calls.push(["end"]); }
  }

  await prepareTestDatabase({ connectionString: "postgres://test/db", ClientClass: FakeClient });

  assert.deepEqual(calls.map(([type]) => type), ["construct", "connect", "query", "query", "end"]);
  assert.equal(calls[3][1], "CREATE ROLE hoscli_app NOLOGIN");
});
