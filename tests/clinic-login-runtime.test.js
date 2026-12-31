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
  assert.equal(await runtime.checkDatabase(), false);
  assert.equal(runtime.adminLoginHandler, null);
  assert.equal(runtime.clinicReservationsHandler, null);
  assert.equal(runtime.clinicNotificationsHandler, null);
  assert.equal(runtime.hospitalReservationsHandler, null);
  assert.equal(runtime.hospitalPrintJobsHandler, null);
  assert.equal(runtime.hospitalReservationSlotsHandler, null);
  assert.equal(runtime.clinicReservationSlotsHandler, null);
  assert.equal(runtime.passwordChangeHandler, null);
  assert.equal(runtime.adminCalendarClosuresHandler, null);
  assert.equal(poolCreated, false);
  await runtime.close();
});

test("clinic login runtime checks database readiness without exposing database results", async () => {
  const queries = [];
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "development", DATABASE_URL: "postgres://dev-db" },
    createPool: () => ({
      async query(query) {
        queries.push(query);
        return { rows: [{ private_data: "must not be returned" }] };
      },
      async end() {},
    }),
  });

  assert.equal(await runtime.checkDatabase(), true);
  assert.deepEqual(queries, [{ text: "SELECT 1", query_timeout: 5000 }]);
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
  assert.equal(runtime.adminLoginHandler, null);
  assert.equal(runtime.clinicReservationsHandler, null);
  assert.equal(runtime.clinicNotificationsHandler, null);
  assert.equal(runtime.hospitalReservationsHandler, null);
  assert.equal(runtime.hospitalReservationSlotsHandler, null);
  assert.equal(runtime.clinicReservationSlotsHandler, null);
  assert.equal(runtime.passwordChangeHandler, null);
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
  assert.equal(typeof runtime.passwordChangeHandler, "function");
  assert.equal(typeof runtime.adminLoginHandler, "function");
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
      if (/FROM reservations WHERE clinic_id = \$1/i.test(sql)) return { rows: [reservation] };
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

test("hospital reservation runtime requires a hospital session and sets the hospital RLS role", async () => {
  const sqlCalls = [];
  const now = new Date("2027-01-01T12:00:00.000Z");
  const reservation = { id: "reservation-1", clinic_id: "clinic-1" };
  const sessionRow = {
    id: "session-1", account_id: "staff-1", role: "hospital_staff", clinic_id: null,
    access: null, authenticated_at: new Date(now.getTime() - 60_000),
    expires_at: new Date(now.getTime() + 60_000), revoked_at: null,
  };
  const accountRow = {
    id: "staff-1", clinic_id: null, role: "hospital_staff", status: "active",
    must_change_password: false, password_changed_at: null,
  };
  const client = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/SELECT reservations\.id, reservations\.patient_name[\s\S]*FROM reservations JOIN clinics/i.test(sql)) return { rows: [reservation] };
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM sessions/i.test(sql)) return { rows: [sessionRow] };
      if (/FROM accounts/i.test(sql)) return { rows: [accountRow] };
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

  const response = await runtime.hospitalReservationsHandler({
    method: "GET",
    headers: { cookie: "__Host-session=session-1" },
    query: { clinicId: "clinic-2" },
  });

  assert.deepEqual(response, { status: 200, body: { reservations: [reservation] } });
  assert.ok(sqlCalls.some(({ sql, parameters }) => sql === "SELECT set_config('app.actor_role', $1, true)" && parameters[0] === "hospital_staff"));
  assert.ok(sqlCalls.some(({ sql, parameters }) => /SELECT reservations\.id, reservations\.patient_name[\s\S]*FROM reservations JOIN clinics/i.test(sql) && parameters.length === 5));
  await runtime.close();
});

test("hospital reservation runtime cancels under the hospital role and records the actor", async () => {
  const sqlCalls = [];
  const now = new Date("2027-01-01T12:00:00.000Z");
  const reservationId = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";
  const previous = { id: reservationId, clinic_id: "clinic-1", status: "confirmed" };
  const updated = { ...previous, status: "cancelled" };
  const sessionRow = {
    id: "session-1", account_id: "staff-1", role: "hospital_staff", clinic_id: null,
    access: null, authenticated_at: new Date(now.getTime() - 60_000),
    expires_at: new Date(now.getTime() + 60_000), revoked_at: null,
  };
  const accountRow = {
    id: "staff-1", clinic_id: null, role: "hospital_staff", status: "active",
    must_change_password: false, password_changed_at: null,
  };
  const client = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservations/i.test(sql)) return { rows: [updated] };
      if (/INSERT INTO reservation_events/i.test(sql)) return { rows: [{ id: 41 }] };
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM sessions/i.test(sql)) return { rows: [sessionRow] };
      if (/FROM accounts/i.test(sql)) return { rows: [accountRow] };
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

  const response = await runtime.hospitalReservationsHandler({
    method: "PATCH",
    reservationId,
    headers: { cookie: "__Host-session=session-1" },
    body: { status: "cancelled" },
  });

  assert.deepEqual(response, { status: 200, body: { reservation: updated } });
  assert.ok(sqlCalls.some(({ sql, parameters }) => sql === "SELECT set_config('app.actor_role', $1, true)" && parameters[0] === "hospital_staff"));
  assert.ok(sqlCalls.some(({ sql, parameters }) => sql === "SELECT set_config('app.clinic_id', $1, true)" && parameters[0] === "clinic-1"));
  const event = sqlCalls.find(({ sql }) => /INSERT INTO reservation_events/i.test(sql));
  assert.equal(event.parameters[3], "hospital_staff");
  assert.equal(event.parameters[4], "staff-1");
  const notification = sqlCalls.find(({ sql }) => /INSERT INTO clinic_notifications/i.test(sql));
  assert.deepEqual(notification.parameters, ["clinic-1", reservationId, 41, "reservation_cancelled"]);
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

test("admin login runtime uses password and second-factor verifiers and persists a secure session", async () => {
  const sqlCalls = [];
  const now = new Date("2027-01-01T12:00:00.000Z");
  const account = {
    id: "admin-account-1", login_id: "admin-a", role: "admin", password_hash: "stored-hash",
    status: "active", clinic_id: null, must_change_password: false, password_changed_at: null,
  };
  let secondFactorVerified = false;
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [account] };
      if (/FROM login_failure_states/i.test(sql)) return { rows: [] };
      return { rows: [] };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "production", DATABASE_URL: "postgres://production-db" },
    createPool: () => pool,
    passwordVerifier: { async verify(password, hash) { return password === "correct" && hash === "stored-hash"; } },
    secondFactorVerifier: { async verify(code, receivedAccount) {
      secondFactorVerified = code === "123456" && receivedAccount.id === account.id;
      return secondFactorVerified;
    } },
    clock: { now: () => now },
  });

  const response = await runtime.adminLoginHandler({ body: {
    loginId: "admin-a", password: "correct", secondFactor: "123456",
  } });

  assert.equal(response.status, 200);
  assert.match(response.setCookie, /^__Host-session=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.equal(secondFactorVerified, true);
  assert.ok(sqlCalls.some(({ sql }) => /INSERT INTO sessions/i.test(sql)));
  assert.ok(sqlCalls.some(({ sql, parameters }) => /admin_login_succeeded/.test(sql) || parameters.includes("admin_login_succeeded")));
  await runtime.close();
});

test("admin login runtime fails closed without a second-factor verifier", async () => {
  const sqlCalls = [];
  const account = {
    id: "admin-account-1", login_id: "admin-a", role: "admin", password_hash: "stored-hash",
    status: "active", clinic_id: null, must_change_password: false, password_changed_at: null,
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [account] };
      return { rows: [] };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "production", DATABASE_URL: "postgres://production-db" },
    createPool: () => pool,
    passwordVerifier: { async verify() { return true; } },
  });

  await assert.rejects(
    runtime.adminLoginHandler({ body: { loginId: "admin-a", password: "correct", secondFactor: "123456" } }),
    AuthenticationError,
  );
  assert.equal(sqlCalls.some(({ sql }) => /INSERT INTO sessions/i.test(sql)), false);
  await runtime.close();
});

test("admin login runtime treats an unresolved Key Vault TOTP key as unconfigured", async () => {
  const sqlCalls = [];
  const account = {
    id: "admin-account-1", login_id: "admin-a", role: "admin", password_hash: "stored-hash",
    status: "active", clinic_id: null, must_change_password: false, password_changed_at: null,
  };
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/FROM accounts/i.test(sql)) return { rows: [account] };
      return { rows: [] };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: {
      NODE_ENV: "production", DATABASE_URL: "postgres://production-db",
      ADMIN_TOTP_ENCRYPTION_KEY: "@Microsoft.KeyVault(VaultName=dev;SecretName=admin-totp-encryption-key)",
    },
    createPool: () => pool,
    passwordVerifier: { async verify() { return true; } },
  });

  await assert.rejects(
    runtime.adminLoginHandler({ body: { loginId: "admin-a", password: "correct", secondFactor: "123456" } }),
    AuthenticationError,
  );
  assert.equal(sqlCalls.some(({ sql }) => /admin_totp_credentials/i.test(sql)), false);
  assert.equal(sqlCalls.some(({ sql }) => /INSERT INTO sessions/i.test(sql)), false);
  await runtime.close();
});

test("admin login cookie authorizes the hospital calendar closure API", async () => {
  const sqlCalls = [];
  const now = new Date("2027-01-01T12:00:00.000Z");
  const accountRow = {
    id: "admin-account-1", login_id: "admin-a", role: "admin", password_hash: "stored-hash",
    status: "active", clinic_id: null, must_change_password: false, password_changed_at: null,
  };
  let savedSession;
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/SELECT \* FROM accounts WHERE login_id/i.test(sql)) return { rows: [accountRow] };
      if (/SELECT \* FROM accounts WHERE id/i.test(sql)) return { rows: [accountRow] };
      if (/FROM login_failure_states/i.test(sql)) return { rows: [] };
      if (/INSERT INTO sessions/i.test(sql)) {
        savedSession = { id: parameters[0], accountId: parameters[1], authenticatedAt: parameters[3], expiresAt: parameters[4] };
        return { rows: [] };
      }
      if (/FROM sessions/i.test(sql)) return { rows: [{
        id: savedSession.id, account_id: accountRow.id, role: "admin", clinic_id: null, access: null,
        authenticated_at: savedSession.authenticatedAt, expires_at: savedSession.expiresAt, revoked_at: null,
      }] };
      if (/FROM calendar_exceptions/i.test(sql)) return { rows: [] };
      return { rows: [] };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: { NODE_ENV: "production", DATABASE_URL: "postgres://production-db" },
    createPool: () => pool,
    passwordVerifier: { async verify() { return true; } },
    secondFactorVerifier: { async verify() { return true; } },
    clock: { now: () => now },
  });

  const login = await runtime.adminLoginHandler({ body: {
    loginId: "admin-a", password: "correct", secondFactor: "123456",
  } });
  const cookie = login.setCookie.split(";")[0];
  const closures = await runtime.adminCalendarClosuresHandler({ method: "GET", headers: { cookie } });

  assert.deepEqual(closures, { status: 200, body: { closures: [] } });
  assert.ok(sqlCalls.some(({ sql }) => /FROM sessions/i.test(sql)));
  assert.ok(sqlCalls.some(({ sql }) => /FROM calendar_exceptions/i.test(sql)));
  await runtime.close();
});

test("admin login runtime loads its encrypted per-account TOTP secret and consumes the code", async () => {
  const { randomBytes } = require("node:crypto");
  const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");
  const sqlCalls = [];
  const now = new Date("1970-01-01T00:00:59.000Z");
  const encryptionKey = randomBytes(32).toString("base64");
  const accountRow = {
    id: "admin-account-1", login_id: "admin-a", role: "admin", password_hash: "stored-hash",
    status: "active", clinic_id: null, must_change_password: false, password_changed_at: null,
  };
  const encryptedSecret = createTotpSecretCipher(encryptionKey).encrypt("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  let savedSession;
  const pool = {
    async query(sql, parameters = []) {
      sqlCalls.push({ sql, parameters });
      if (/SELECT \* FROM accounts WHERE login_id/i.test(sql)) return { rows: [accountRow] };
      if (/SELECT \* FROM accounts WHERE id/i.test(sql)) return { rows: [accountRow] };
      if (/FROM login_failure_states/i.test(sql)) return { rows: [] };
      if (/INSERT INTO sessions/i.test(sql)) {
        savedSession = { id: parameters[0], accountId: parameters[1], authenticatedAt: parameters[3], expiresAt: parameters[4] };
        return { rows: [] };
      }
      if (/FROM sessions/i.test(sql)) return { rows: [{
        id: savedSession.id, account_id: accountRow.id, role: "admin", clinic_id: null, access: null,
        authenticated_at: savedSession.authenticatedAt, expires_at: savedSession.expiresAt, revoked_at: null,
      }] };
      if (/INSERT INTO audit_logs/i.test(sql)) return { rows: [] };
      if (/FROM calendar_exceptions/i.test(sql)) return { rows: [] };
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql, parameters = []) {
          sqlCalls.push({ sql, parameters });
          if (/SELECT account_id, secret_ciphertext/i.test(sql)) return { rows: [{
            account_id: accountRow.id, secret_ciphertext: encryptedSecret, last_accepted_counter: "0",
          }] };
          if (/UPDATE admin_totp_credentials/i.test(sql)) return { rows: [{ account_id: accountRow.id }] };
          return { rows: [] };
        },
        release() {},
      };
    },
    async end() {},
  };
  const runtime = createClinicLoginRuntime({
    environment: {
      NODE_ENV: "production", DATABASE_URL: "postgres://production-db",
      ADMIN_TOTP_ENCRYPTION_KEY: encryptionKey,
    },
    createPool: () => pool,
    passwordVerifier: { async verify() { return true; } },
    clock: { now: () => now },
  });

  const response = await runtime.adminLoginHandler({ body: {
    loginId: "admin-a", password: "correct", secondFactor: "287082",
  } });

  assert.equal(response.status, 200);
  const calendarResponse = await runtime.adminCalendarClosuresHandler({
    method: "GET",
    headers: { cookie: response.setCookie.split(";")[0] },
  });
  assert.deepEqual(calendarResponse, { status: 200, body: { closures: [] } });
  assert.ok(sqlCalls.some(({ sql, parameters }) => /SELECT set_config\('app.account_id'/i.test(sql) && parameters[0] === accountRow.id));
  assert.ok(sqlCalls.some(({ sql, parameters }) => /UPDATE admin_totp_credentials/i.test(sql) && parameters[1] === 1));
  assert.ok(sqlCalls.some(({ sql }) => /FROM calendar_exceptions/i.test(sql)));
  await runtime.close();
});
