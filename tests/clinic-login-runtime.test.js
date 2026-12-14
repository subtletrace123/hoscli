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
  assert.equal(runtime.clinicReservationsHandler, null);
  assert.equal(runtime.adminCalendarClosuresHandler, null);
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
  assert.equal(runtime.clinicReservationsHandler, null);
  assert.equal(runtime.adminCalendarClosuresHandler, null);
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
  assert.equal(typeof runtime.adminCalendarClosuresHandler, "function");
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

test("clinic login runtime connects validated clinic sessions to the RLS-scoped reservation repository", async () => {
  const sqlCalls = [];
  const now = new Date("2027-01-01T12:00:00.000Z");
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
  const sessionRow = {
    id: "session-1",
    account_id: "account-1",
    role: "clinic",
    clinic_id: "clinic-1",
    access: null,
    authenticated_at: new Date(now.getTime() - 60_000),
    expires_at: new Date(now.getTime() + 60_000),
    revoked_at: null,
  };
  const reservation = { id: "reservation-1", clinic_id: "clinic-1" };
  const client = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/SELECT \* FROM reservations/i.test(sql)) return { rows: [reservation] };
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM sessions/i.test(sql)) return { rows: [sessionRow] };
      if (/FROM accounts/i.test(sql)) return { rows: [accountRow] };
      if (/FROM calendar_exceptions/i.test(sql)) return { rows: [{ calendar_date: "2027-01-04" }] };
      return { rows: [] };
    },
    async connect() { return client; },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development", DATABASE_URL: "postgres://dev-db" },
    createPool: () => pool,
    clock: { now: () => now },
  });

  const response = await runtime.clinicReservationsHandler({
    method: "GET",
    headers: { cookie: "__Host-session=session-1" },
  });

  assert.deepEqual(response, { status: 200, body: { reservations: [reservation] } });
  assert.ok(sqlCalls.some((call) => call.sql === "SELECT set_config('app.clinic_id', $1, true)" && call.parameters[0] === "clinic-1"));
  assert.ok(sqlCalls.some((call) => /FROM reservations WHERE clinic_id = \$1/i.test(call.sql) && call.parameters[0] === "clinic-1"));
  await assert.rejects(
    runtime.clinicReservationsHandler({
      method: "POST",
      headers: { cookie: "__Host-session=session-1" },
      body: {
        patientName: "Synthetic Patient", birthDate: "1980-01-02", referralCategory: "胃",
        visitDate: "2027-01-04", visitTime: "09:30",
      },
    }),
    (error) => error.status === 400 && error.code === "INVALID_RESERVATION",
  );
  assert.ok(sqlCalls.some(({ sql, parameters }) => /FROM calendar_exceptions/i.test(sql) && parameters[0] === "2027-01-04"));
  await runtime.close();
});

test("clinic reservation runtime rejects missing sessions before querying reservations", async () => {
  const sqlCalls = [];
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      return { rows: [] };
    },
    async connect() { throw new Error("reservation query must not run"); },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development", DATABASE_URL: "postgres://dev-db" },
    createPool: () => pool,
  });

  await assert.rejects(
    runtime.clinicReservationsHandler({ method: "GET", headers: {} }),
    (error) => error.status === 401 && error.code === "UNAUTHENTICATED",
  );
  assert.equal(sqlCalls.length, 0);
  await runtime.close();
});

test("calendar closure runtime rejects a clinic session before reading closure data", async () => {
  const sqlCalls = [];
  const now = new Date("2027-01-01T12:00:00.000Z");
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM sessions/i.test(sql)) return { rows: [{
        id: "session-1", account_id: "account-1", role: "clinic", clinic_id: "clinic-1",
        access: null, authenticated_at: new Date(now.getTime() - 60_000),
        expires_at: new Date(now.getTime() + 60_000), revoked_at: null,
      }] };
      if (/FROM accounts/i.test(sql)) return { rows: [{
        id: "account-1", clinic_id: "clinic-1", role: "clinic", status: "active",
        must_change_password: false, password_changed_at: null,
      }] };
      return { rows: [] };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development", DATABASE_URL: "postgres://dev-db" },
    createPool: () => pool,
    clock: { now: () => now },
  });

  await assert.rejects(
    runtime.adminCalendarClosuresHandler({ method: "GET", headers: { cookie: "__Host-session=session-1" } }),
    (error) => error.status === 403 && error.code === "FORBIDDEN",
  );
  assert.equal(sqlCalls.some(({ sql }) => /FROM calendar_exceptions/i.test(sql)), false);
  await runtime.close();
});
