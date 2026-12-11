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

test("clinic login runtime leaves Key Vault references unresolved until Azure supplies the secret", async () => {
  let poolCreated = false;
  const runtime = createClinicLoginRuntime({
    environment: {
      NODE_ENV: "development",
      DATABASE_URL: "@Microsoft.KeyVault(VaultName=dev;SecretName=postgres-app-database-url)",
    },
    createPool() { poolCreated = true; throw new Error("must not parse unresolved reference"); },
  });

  assert.equal(runtime.clinicLoginHandler, null);
  assert.equal(poolCreated, false);
  await runtime.close();
});

test("clinic login runtime uses PostgreSQL auth-state repositories in production mode", async () => {
  const sqlCalls = [];
  let closed = false;
  const accountRow = {
    id: "account-1",
    clinic_id: "clinic-1",
    login_id: "clinic-a",
    role: "clinic",
    password_hash: "test-hash",
    status: "active",
    must_change_password: false,
    password_changed_at: null,
  };
  const client = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/SELECT[\s\S]+FOR UPDATE/i.test(sql)) {
        return { rows: [{ consecutive_failures: 0, restriction_stage: 0, blocked_until: null, last_failed_at: null }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [accountRow] };
      return { rows: [] };
    },
    async connect() { return client; },
    async end() { closed = true; },
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "production", DATABASE_URL: "postgres://production-db" },
    createPool: () => pool,
    passwordVerifier: { async verify() { return false; } },
  });

  assert.equal(typeof runtime.clinicLoginHandler, "function");
  await assert.rejects(
    runtime.clinicLoginHandler({ body: { loginId: "clinic-a", password: "wrong" } }),
    AuthenticationError,
  );
  assert.ok(sqlCalls.some((call) => /login_failure_states/i.test(call.sql)));
  assert.ok(sqlCalls.some((call) => /INSERT INTO audit_logs/i.test(call.sql)));
  await runtime.close();
  assert.equal(closed, true);
});

test("clinic login runtime wires the PostgreSQL account repository into the HTTP handler", async () => {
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
  assert.ok(queries.some((query) => /WHERE login_id = \$1/i.test(query.sql)));
  assert.ok(queries.some((query) => /INSERT INTO audit_logs/i.test(query.sql)));
  assert.ok(queries.some((query) => query.parameters?.includes("missing-clinic")));
  assert.equal(poolCalls[0].environment.DATABASE_URL, "postgres://dev-db");
  await runtime.close();
  assert.equal(closed, true);
});

test("successful clinic login persists session and audit event through PostgreSQL repositories", async () => {
  const sqlCalls = [];
  const accountRow = {
    id: "account-1",
    clinic_id: "clinic-1",
    login_id: "clinic-a",
    role: "clinic",
    password_hash: "test-hash",
    status: "active",
    must_change_password: false,
    password_changed_at: null,
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [accountRow] };
      return { rows: [] };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development", DATABASE_URL: "postgres://dev-db" },
    createPool: () => pool,
    passwordVerifier: { async verify() { return true; } },
  });

  const session = await runtime.clinicLoginHandler({
    body: { loginId: "clinic-a", password: "Correct1!" },
  });

  assert.deepEqual(session.body, { passwordChangeRequired: false });
  assert.ok(sqlCalls.some((call) => /INSERT INTO sessions/i.test(call.sql)));
  assert.ok(sqlCalls.some((call) => /INSERT INTO audit_logs/i.test(call.sql)));
  await runtime.close();
});
