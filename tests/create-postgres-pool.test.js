const assert = require("node:assert/strict");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");

test("PostgreSQL pool requires a connection string", () => {
  class Pool {
    constructor() {
      assert.fail("Pool must not be created without DATABASE_URL");
    }
  }

  assert.throws(
    () => createPostgresPool({ PoolClass: Pool, connectionString: "" }),
    /DATABASE_URL is required/,
  );
});

test("PostgreSQL pool verifies TLS by default", () => {
  let options;
  class Pool {
    constructor(receivedOptions) {
      options = receivedOptions;
    }
  }

  createPostgresPool({
    PoolClass: Pool,
    connectionString: "postgres://user:secret@db.example.test/hoscli",
    environment: {},
  });

  assert.equal(options.connectionString, "postgres://user:secret@db.example.test/hoscli");
  assert.deepEqual(options.ssl, { rejectUnauthorized: true });
  assert.equal(options.connectionTimeoutMillis, 5000);
});

test("PostgreSQL pool allows TLS to be explicitly disabled for local development", () => {
  let options;
  class Pool {
    constructor(receivedOptions) {
      options = receivedOptions;
    }
  }

  createPostgresPool({
    PoolClass: Pool,
    connectionString: "postgres://localhost/hoscli",
    sslMode: "disable",
  });

  assert.equal(options.ssl, false);
});

test("PostgreSQL pool rejects TLS options embedded in the connection URL", () => {
  assert.throws(
    () => createPostgresPool({
      PoolClass: class {},
      connectionString: "postgres://localhost/hoscli?sslmode=no-verify",
    }),
    /SSL settings must use PGSSLMODE/,
  );
});

test("PostgreSQL pool never disables TLS in production", () => {
  assert.throws(
    () => createPostgresPool({
      PoolClass: class {},
      connectionString: "postgres://localhost/hoscli",
      sslMode: "disable",
      environment: { NODE_ENV: "production" },
    }),
    /TLS cannot be disabled in production/,
  );
});
