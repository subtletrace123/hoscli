const assert = require("node:assert/strict");
const test = require("node:test");
const { AuthenticationError } = require("../src/auth/authentication-error");
const { createClinicLoginRuntime } = require("../src/web/create-clinic-login-runtime");

test("clinic login runtime leaves the route unavailable until DATABASE_URL is configured", async () => {
  let poolCreated = false;
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development" },
    createPool() { poolCreated = true; throw new Error("must not create pool"); },
  });

  assert.equal(runtime.clinicLoginHandler, null);
  assert.equal(poolCreated, false);
  await runtime.close();
});

test("clinic login runtime requires durable auth state before production mode", () => {
  let poolCreated = false;

  assert.throws(
    () => createClinicLoginRuntime({
      environment: { NODE_ENV: "production", DATABASE_URL: "postgres://example" },
      createPool() { poolCreated = true; },
    }),
    /durable login failure and audit repositories/,
  );
  assert.equal(poolCreated, false);
});

test("clinic login runtime wires PostgreSQL account and session repositories into the HTTP handler", async () => {
  const queries = [];
  const poolCalls = [];
  let closed = false;
  const pool = {
    async query(sql, parameters) {
      queries.push({ sql, parameters });
      return { rows: [] };
    },
    async end() { closed = true; },
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development", DATABASE_URL: "postgres://dev-db" },
    createPool(options) { poolCalls.push(options); return pool; },
  });

  assert.equal(typeof runtime.clinicLoginHandler, "function");
  await assert.rejects(
    runtime.clinicLoginHandler({ body: { loginId: "missing-clinic", password: "wrong" } }),
    AuthenticationError,
  );
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /WHERE login_id = \$1/i);
  assert.deepEqual(queries[0].parameters, ["missing-clinic"]);
  assert.equal(poolCalls[0].environment.DATABASE_URL, "postgres://dev-db");
  await runtime.close();
  assert.equal(closed, true);
});
