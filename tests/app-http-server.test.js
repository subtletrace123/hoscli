const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createAppHttpServer } = require("../src/web/create-app-http-server");
const { createClinicLoginHandler } = require("../src/web/create-clinic-login-handler");
const { LoginRestrictedError } = require("../src/auth/authentication-error");

async function startServer(t, options) {
  const server = createAppHttpServer(options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("HTTP server routes health and clinic login and serializes the secure response", async (t) => {
  let receivedRequest;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async (request) => {
      receivedRequest = request;
      return {
        status: 200,
        setCookie: "__Host-session=session-1; Path=/; Secure; HttpOnly; SameSite=Lax",
        headers: { "X-Frame-Options": "DENY" },
        body: { passwordChangeRequired: false },
      };
    },
  });

  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const login = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "theme=dark", origin: new URL(baseUrl).origin },
    body: JSON.stringify({ loginId: "clinic-a", password: "Correct1!" }),
  });

  assert.equal(login.status, 200);
  assert.equal(login.headers.get("set-cookie"), "__Host-session=session-1; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.equal(login.headers.get("x-frame-options"), "DENY");
  assert.equal(login.headers.get("cache-control"), "no-store");
  assert.deepEqual(await login.json(), { passwordChangeRequired: false });
  assert.deepEqual(receivedRequest.body, { loginId: "clinic-a", password: "Correct1!" });
  assert.equal(receivedRequest.headers.cookie, "theme=dark");
});

test("HTTP server keeps liveness green and reports database readiness separately", async (t) => {
  const baseUrl = await startServer(t, {
    readinessCheck: async () => false,
    clinicLoginHandler: null,
  });

  const health = await fetch(`${baseUrl}/healthz`);
  const readiness = await fetch(`${baseUrl}/readyz`);

  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  assert.equal(readiness.status, 503);
  assert.deepEqual(await readiness.json(), {
    error: { code: "SERVICE_UNAVAILABLE", message: "Service is not ready" },
  });
});

test("HTTP server reports ready only after the database readiness check succeeds", async (t) => {
  let checks = 0;
  const baseUrl = await startServer(t, {
    readinessCheck: async () => {
      checks += 1;
      return true;
    },
    clinicLoginHandler: null,
  });

  const response = await fetch(`${baseUrl}/readyz`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready" });
  assert.equal(checks, 1);
});

test("HTTP server shares and briefly caches database readiness checks", async (t) => {
  let checks = 0;
  const baseUrl = await startServer(t, {
    readinessCheck: async () => {
      checks += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return true;
    },
    clinicLoginHandler: null,
  });

  const responses = await Promise.all([
    fetch(`${baseUrl}/readyz`),
    fetch(`${baseUrl}/readyz`),
  ]);
  const cachedResponse = await fetch(`${baseUrl}/readyz`);

  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.equal(cachedResponse.status, 200);
  assert.equal(checks, 1);
});

test("HTTP server hides database readiness errors", async (t) => {
  const baseUrl = await startServer(t, {
    readinessCheck: async () => { throw new Error("database password leaked"); },
    clinicLoginHandler: null,
  });

  const response = await fetch(`${baseUrl}/readyz`);

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: { code: "SERVICE_UNAVAILABLE", message: "Service is not ready" },
  });
});

test("HTTP server serves the login, reservation, and slot pages with their assets", async (t) => {
  const baseUrl = await startServer(t, { clinicLoginHandler: null });
  const clinicLogin = await fetch(`${baseUrl}/`);
  const hospitalLogin = await fetch(`${baseUrl}/hospital/login`);
  const passwordChange = await fetch(`${baseUrl}/clinic/password-change`);
  const clinic = await fetch(`${baseUrl}/clinic/reservations/new`);
  const clinicReservations = await fetch(`${baseUrl}/clinic/reservations`);
  const clinicReservationsScript = await fetch(`${baseUrl}/clinic-reservations.js`);
  const hospital = await fetch(`${baseUrl}/hospital/reservation-slots`);
  const hospitalReservations = await fetch(`${baseUrl}/hospital/reservations`);
  const styles = await fetch(`${baseUrl}/styles.css`);
  const script = await fetch(`${baseUrl}/clinic-reservation.js`);

  assert.equal(clinicLogin.status, 200);
  assert.equal(hospitalLogin.status, 200);
  assert.match(await hospitalLogin.text(), /id="hospital-login-form"/);
  assert.match(await passwordChange.text(), /id="password-change-form"/);
  assert.equal(clinic.status, 200);
  assert.match(clinic.headers.get("content-type"), /text\/html; charset=utf-8/i);
  assert.match(await clinic.text(), /id="reservation-form"/);
  assert.equal(clinicReservations.status, 200);
  assert.match(await clinicReservations.text(), /id="reservations-table"/);
  assert.equal(clinicReservationsScript.status, 200);
  assert.match(clinicReservationsScript.headers.get("content-type"), /text\/javascript; charset=utf-8/i);
  assert.equal(hospital.status, 200);
  assert.match(hospital.headers.get("content-type"), /text\/html; charset=utf-8/i);
  assert.match(await hospital.text(), /id="slot-form"/);
  assert.equal(hospitalReservations.status, 200);
  assert.match(await hospitalReservations.text(), /id="reservations-table"/);
  assert.equal(styles.status, 200);
  assert.match(styles.headers.get("content-type"), /text\/css; charset=utf-8/i);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /text\/javascript; charset=utf-8/i);
});

test("HTTP server routes admin calendar closure list, create, and delete operations", async (t) => {
  const received = [];
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    adminCalendarClosuresHandler: async (request) => {
      received.push(request);
      return { status: request.method === "POST" ? 201 : 200, body: { ok: true } };
    },
  });
  const origin = new URL(baseUrl).origin;

  const list = await fetch(`${baseUrl}/api/admin/calendar-closures`, { headers: { origin } });
  const create = await fetch(`${baseUrl}/api/admin/calendar-closures`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ calendarDate: "2027-01-04", reason: "Holiday" }),
  });
  const remove = await fetch(`${baseUrl}/api/admin/calendar-closures/2027-01-04`, {
    method: "DELETE",
    headers: { origin },
  });

  assert.equal(list.status, 200);
  assert.equal(create.status, 201);
  assert.equal(remove.status, 200);
  assert.deepEqual(received.map(({ method, calendarDate }) => [method, calendarDate]), [
    ["GET", undefined], ["POST", undefined], ["DELETE", "2027-01-04"],
  ]);
  assert.deepEqual(received[1].body, { calendarDate: "2027-01-04", reason: "Holiday" });
});

test("HTTP server routes admin login requests to the admin login handler", async (t) => {
  let received;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    adminLoginHandler: async (request) => {
      received = request;
      return { status: 200, setCookie: "__Host-session=admin-session; Path=/; Secure; HttpOnly; SameSite=Lax", body: {} };
    },
  });

  const response = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { origin: new URL(baseUrl).origin, "content-type": "application/json" },
    body: JSON.stringify({ loginId: "admin-a", password: "secret", secondFactor: "123456" }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), "__Host-session=admin-session; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.deepEqual(received.body, { loginId: "admin-a", password: "secret", secondFactor: "123456" });
});

test("HTTP server routes hospital staff login requests to its handler", async (t) => {
  let received;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    hospitalLoginHandler: async (request) => {
      received = request;
      return { status: 200, setCookie: "__Host-session=hospital-session; Path=/; Secure; HttpOnly; SameSite=Lax", body: {} };
    },
  });
  const response = await fetch(`${baseUrl}/api/hospital/login`, {
    method: "POST",
    headers: { origin: new URL(baseUrl).origin, "content-type": "application/json" },
    body: JSON.stringify({ loginId: "hospital-a", password: "secret" }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /hospital-session/);
  assert.deepEqual(received.body, { loginId: "hospital-a", password: "secret" });
});

test("HTTP server routes hospital reservation list requests to the hospital handler", async (t) => {
  let received;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    hospitalReservationsHandler: async (request) => {
      received = request;
      return { status: 200, body: { reservations: [] } };
    },
  });

  const response = await fetch(`${baseUrl}/api/hospital/reservations?limit=25&offset=50`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reservations: [] });
  assert.deepEqual(received.query, { limit: "25", offset: "50" });
  assert.equal(received.method, "GET");
});

test("HTTP server routes hospital print job claim, slip, and printed confirmation requests", async (t) => {
  const received = [];
  const printJobId = "d3a0fc49-77fc-41e6-a886-b8f95638eb34";
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    hospitalPrintJobsHandler: async (request) => {
      received.push(request);
      if (request.action === "slip") {
        return { status: 200, contentType: "text/html; charset=utf-8", body: "<html>print slip</html>" };
      }
      return { status: 200, body: { action: request.action } };
    },
  });
  const origin = new URL(baseUrl).origin;
  const claim = await fetch(`${baseUrl}/api/hospital/print-jobs/claim`, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ limit: 1 }),
  });
  const slip = await fetch(`${baseUrl}/api/hospital/print-jobs/${printJobId}/slip`);
  const sent = await fetch(`${baseUrl}/api/hospital/print-jobs/${printJobId}`, {
    method: "PATCH", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ printed: true }),
  });
  const failed = await fetch(`${baseUrl}/api/hospital/print-jobs/${printJobId}`, {
    method: "PATCH", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ failed: true }),
  });

  assert.equal(claim.status, 200);
  assert.equal(slip.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(await slip.text(), "<html>print slip</html>");
  assert.equal(sent.status, 200);
  assert.equal(failed.status, 200);
  assert.deepEqual(received.map(({ method, action, printJobId: id, body }) => ({ method, action, printJobId: id, body })), [
    { method: "POST", action: "claim", printJobId: undefined, body: { limit: 1 } },
    { method: "GET", action: "slip", printJobId, body: undefined },
    { method: "PATCH", action: "result", printJobId, body: { printed: true } },
    { method: "PATCH", action: "result", printJobId, body: { failed: true } },
  ]);
});

test("HTTP server routes hospital reservation cancellation to the hospital handler", async (t) => {
  let received;
  const reservationId = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    hospitalReservationsHandler: async (request) => {
      received = request;
      return { status: 200, body: { reservation: { id: request.reservationId, status: request.body.status } } };
    },
  });

  const response = await fetch(`${baseUrl}/api/hospital/reservations/${reservationId}`, {
    method: "PATCH",
    headers: { origin: new URL(baseUrl).origin, "content-type": "application/json" },
    body: JSON.stringify({ status: "cancelled" }),
  });

  assert.equal(response.status, 200);
  assert.equal(received.method, "PATCH");
  assert.equal(received.path, `/api/hospital/reservations/${reservationId}`);
  assert.deepEqual(received.query, {});
  assert.deepEqual(received.body, { status: "cancelled" });
  assert.equal(received.reservationId, reservationId);
  assert.deepEqual(await response.json(), { reservation: { id: reservationId, status: "cancelled" } });
});

test("HTTP server rejects cross-origin hospital reservation changes before the handler", async (t) => {
  let called = false;
  const reservationId = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    hospitalReservationsHandler: async () => { called = true; return { status: 200, body: {} }; },
  });

  const response = await fetch(`${baseUrl}/api/hospital/reservations/${reservationId}`, {
    method: "PATCH",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: JSON.stringify({ visitDate: "2027-01-06", visitTime: "11:30" }),
  });

  assert.equal(response.status, 403);
  assert.equal(called, false);
});

test("HTTP server routes hospital slot configuration and clinic slot availability requests", async (t) => {
  const received = [];
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    hospitalReservationSlotsHandler: async (request) => {
      received.push(["hospital", request]);
      return { status: 200, body: { slots: [] } };
    },
    clinicReservationSlotsHandler: async (request) => {
      received.push(["clinic", request]);
      return { status: 200, body: { slots: [] } };
    },
  });
  const origin = new URL(baseUrl).origin;

  const available = await fetch(`${baseUrl}/api/clinic/reservation-slots?date=2027-01-06`);
  const configure = await fetch(`${baseUrl}/api/hospital/reservation-slots`, {
    method: "PUT",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 3 }),
  });

  assert.equal(available.status, 200);
  assert.equal(configure.status, 200);
  assert.deepEqual(received.map(([role, request]) => [role, request.method, request.query, request.body]), [
    ["clinic", "GET", { date: "2027-01-06" }, undefined],
    ["hospital", "PUT", {}, { visitDate: "2027-01-06", visitTime: "11:30", referralCategory: "大腸", capacity: 3 }],
  ]);
});

test("HTTP server rejects cross-origin admin login requests before authentication", async (t) => {
  let calls = 0;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    adminLoginHandler: async () => { calls += 1; return { status: 200, body: {} }; },
  });

  const response = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: JSON.stringify({ loginId: "admin-a", password: "secret", secondFactor: "123456" }),
  });

  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test("HTTP server connects the clinic login handler and returns its secure session cookie", async (t) => {
  const clinicLoginHandler = createClinicLoginHandler({
    authenticate: async () => ({ id: "session-http", access: undefined }),
  });
  const baseUrl = await startServer(t, { clinicLoginHandler });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
    body: JSON.stringify({ loginId: "clinic-a", password: "Correct1!" }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), "__Host-session=session-http; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.deepEqual(await response.json(), { passwordChangeRequired: false });
});

test("HTTP server routes the password-change request and returns the rotated session cookie", async (t) => {
  let received;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    passwordChangeHandler: async (request) => {
      received = request;
      return {
        status: 200,
        setCookie: "__Host-session=rotated-session; Path=/; Secure; HttpOnly; SameSite=Lax",
        body: {},
      };
    },
  });
  const response = await fetch(`${baseUrl}/api/clinic/password-change`, {
    method: "POST",
    headers: {
      origin: new URL(baseUrl).origin,
      cookie: "__Host-session=initial-password-session",
      "content-type": "application/json",
    },
    body: JSON.stringify({ newPassword: "StrongPass1!" }),
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /rotated-session/);
  assert.deepEqual(received.body, { newPassword: "StrongPass1!" });
  assert.equal(received.headers.cookie, "__Host-session=initial-password-session");
});

test("HTTP server routes clinic reservation GET and POST requests to the authenticated handler", async (t) => {
  const received = [];
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    clinicReservationsHandler: async (request) => {
      received.push(request);
      return request.method === "GET"
        ? { status: 200, body: { reservations: [] } }
        : { status: 201, body: { reservation: { id: "reservation-1" } } };
    },
  });
  const origin = new URL(baseUrl).origin;

  const list = await fetch(`${baseUrl}/api/clinic/reservations?limit=20&offset=40`, {
    headers: { origin, cookie: "__Host-session=session-1" },
  });
  const create = await fetch(`${baseUrl}/api/clinic/reservations`, {
    method: "POST",
    headers: {
      "content-type": "application/json", "idempotency-key": "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1",
      origin, cookie: "__Host-session=session-1",
    },
    body: JSON.stringify({ patientName: "Synthetic Patient" }),
  });

  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), { reservations: [] });
  assert.equal(create.status, 201);
  assert.deepEqual(await create.json(), { reservation: { id: "reservation-1" } });
  assert.deepEqual(received.map(({ method }) => method), ["GET", "POST"]);
  assert.deepEqual(received[0].query, { limit: "20", offset: "40" });
  assert.equal(received[1].body.patientName, "Synthetic Patient");
  assert.equal(received[1].headers["idempotency-key"], "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1");
});

test("HTTP server routes clinic notification list and acknowledgement requests", async (t) => {
  const received = [];
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    clinicNotificationsHandler: async (request) => {
      received.push(request);
      return request.method === "GET"
        ? { status: 200, body: { notifications: [] } }
        : { status: 200, body: { notification: { id: request.notificationId, acknowledged_at: "2027-01-10T01:00:00.000Z" } } };
    },
  });
  const origin = new URL(baseUrl).origin;
  const notificationId = "0fb74f7e-9b62-4629-970f-baa33944f85b";
  const list = await fetch(`${baseUrl}/api/clinic/notifications`, {
    headers: { origin, cookie: "__Host-session=session-1" },
  });
  const acknowledge = await fetch(`${baseUrl}/api/clinic/notifications/${notificationId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", origin, cookie: "__Host-session=session-1" },
    body: JSON.stringify({ status: "acknowledged" }),
  });

  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), { notifications: [] });
  assert.equal(acknowledge.status, 200);
  assert.deepEqual(received.map(({ method }) => method), ["GET", "PATCH"]);
  assert.equal(received[1].notificationId, notificationId);
  assert.deepEqual(received[1].body, { status: "acknowledged" });
});

test("HTTP server returns 503 when clinic reservation database access is unavailable", async (t) => {
  const logs = [];
  const baseUrl = await startServer(t, {
    logger: { error(entry) { logs.push(entry); } },
    clinicLoginHandler: null,
    clinicReservationsHandler: null,
  });

  const response = await fetch(`${baseUrl}/api/clinic/reservations`, {
    headers: { origin: new URL(baseUrl).origin, cookie: "__Host-session=session-1" },
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: { code: "SERVICE_UNAVAILABLE", message: "Reservations are unavailable" },
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 503);
});

test("HTTP server rejects cross-origin clinic reservation writes", async (t) => {
  let called = false;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    clinicReservationsHandler: async () => { called = true; return { status: 201, body: {} }; },
  });

  const response = await fetch(`${baseUrl}/api/clinic/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://attacker.example" },
    body: JSON.stringify({ patientName: "Synthetic Patient" }),
  });
  const itemResponse = await fetch(`${baseUrl}/api/clinic/reservations/65a1fb56-1f71-4c32-9086-417c2f4b4cd9`, {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "https://attacker.example" },
    body: JSON.stringify({ status: "cancelled" }),
  });

  assert.equal(response.status, 403);
  assert.equal(itemResponse.status, 403);
  assert.equal(called, false);
});

test("HTTP server routes clinic reservation item GET and PATCH requests", async (t) => {
  const received = [];
  const baseUrl = await startServer(t, {
    clinicLoginHandler: null,
    clinicReservationsHandler: async (request) => {
      received.push(request);
      return { status: 200, body: { reservation: { id: request.reservationId, status: request.body?.status ?? "confirmed" } } };
    },
  });
  const reservationId = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";
  const origin = new URL(baseUrl).origin;

  const get = await fetch(`${baseUrl}/api/clinic/reservations/${reservationId}`, {
    headers: { origin, cookie: "__Host-session=session-1" },
  });
  const patch = await fetch(`${baseUrl}/api/clinic/reservations/${reservationId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", origin, cookie: "__Host-session=session-1" },
    body: JSON.stringify({ status: "cancelled" }),
  });

  assert.equal(get.status, 200);
  assert.deepEqual(await get.json(), { reservation: { id: reservationId, status: "confirmed" } });
  assert.equal(patch.status, 200);
  assert.deepEqual(await patch.json(), { reservation: { id: reservationId, status: "cancelled" } });
  assert.deepEqual(received.map(({ reservationId: id }) => id), [reservationId, reservationId]);
});

test("HTTP server rejects unsupported methods, content types, and malformed JSON", async (t) => {
  let calls = 0;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async () => { calls += 1; return { status: 200, body: {} }; },
  });

  const method = await fetch(`${baseUrl}/api/clinic/login`);
  const contentType = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "text/plain", origin: new URL(baseUrl).origin },
    body: "login",
  });
  const malformed = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
    body: "{",
  });

  assert.equal(method.status, 405);
  assert.equal(method.headers.get("allow"), "POST");
  assert.equal(contentType.status, 415);
  assert.equal(malformed.status, 400);
  assert.equal(calls, 0);
});

test("HTTP server hides unexpected authentication and database errors", async (t) => {
  const logs = [];
  const baseUrl = await startServer(t, {
    logger: { error(entry) { logs.push(entry); } },
    clinicLoginHandler: async () => { throw new Error("connection string leaked"); },
  });

  const response = await fetch(`${baseUrl}/api/clinic/login?loginId=patient-secret`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
    body: JSON.stringify({ loginId: "clinic-a", password: "secret" }),
  });

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: { code: "INTERNAL_ERROR", message: "Internal server error" },
  });
  assert.match(response.headers.get("x-request-id"), /^[0-9a-f-]{36}$/i);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "http_server_error");
  assert.equal(logs[0].requestId, response.headers.get("x-request-id"));
  assert.equal(logs[0].method, "POST");
  assert.equal(logs[0].route, "/api/clinic/login");
  assert.equal(logs[0].status, 500);
  assert.equal(logs[0].errorName, "Error");
  assert.equal(logs[0].errorCode, "UNCLASSIFIED");
  assert.ok(!Number.isNaN(Date.parse(logs[0].timestamp)));
  assert.doesNotMatch(JSON.stringify(logs), /connection string leaked|patient-secret|secret/);
});

test("HTTP server preserves safe authentication status and rate-limit responses", async (t) => {
  const logs = [];
  const baseUrl = await startServer(t, {
    logger: { error(entry) { logs.push(entry); } },
    clinicLoginHandler: async ({ body }) => {
      const error = new Error(body.loginId === "blocked" ? "Login temporarily restricted" : "Authentication failed");
      error.status = body.loginId === "blocked" ? 429 : 401;
      error.code = body.loginId === "blocked" ? "LOGIN_RESTRICTED" : "INVALID_CREDENTIALS";
      throw error;
    },
  });

  for (const [loginId, expectedStatus, expectedCode] of [
    ["wrong", 401, "INVALID_CREDENTIALS"],
    ["blocked", 429, "LOGIN_RESTRICTED"],
  ]) {
    const response = await fetch(`${baseUrl}/api/clinic/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
      body: JSON.stringify({ loginId, password: "secret" }),
    });
    assert.equal(response.status, expectedStatus);
    assert.equal((await response.json()).error.code, expectedCode);
  }
  assert.deepEqual(logs, []);
});

test("HTTP error log uses a route template without reservation IDs or query values", async (t) => {
  const logs = [];
  const reservationId = "65a1fb56-1f71-4c32-9086-417c2f4b4cd9";
  const baseUrl = await startServer(t, {
    logger: { error(entry) { logs.push(entry); } },
    clinicReservationsHandler: async () => { throw new Error("unexpected repository failure"); },
  });

  const response = await fetch(`${baseUrl}/api/clinic/reservations/${reservationId}?patientName=Sensitive%20Name`);

  assert.equal(response.status, 500);
  assert.equal(logs[0].route, "/api/clinic/reservations/:id");
  assert.doesNotMatch(JSON.stringify(logs), new RegExp(`${reservationId}|Sensitive Name`));
});

test("HTTP server still returns a safe response when the error logger fails", async (t) => {
  const baseUrl = await startServer(t, {
    logger: { error() { throw new Error("log sink unavailable"); } },
    clinicLoginHandler: async () => { throw new Error("database unavailable"); },
  });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
    body: JSON.stringify({ loginId: "clinic-a", password: "secret" }),
  });

  assert.equal(response.status, 500);
  assert.equal((await response.json()).error.code, "INTERNAL_ERROR");
});

test("LoginRestrictedError is returned as HTTP 429 without its retry timestamp", async (t) => {
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async () => { throw new LoginRestrictedError(new Date("2026-12-11T02:05:00.000Z")); },
  });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
    body: JSON.stringify({ loginId: "clinic-a", password: "secret" }),
  });

  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), {
    error: { code: "LOGIN_RESTRICTED", message: "Login temporarily restricted" },
  });
});

test("HTTP server limits the JSON body size", async (t) => {
  let calls = 0;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async () => { calls += 1; return { status: 200, body: {} }; },
  });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(baseUrl).origin },
    body: JSON.stringify({ value: "x".repeat(17 * 1024) }),
  });

  assert.equal(response.status, 413);
  assert.equal(calls, 0);
});

test("HTTP server returns 404 for unknown paths", async (t) => {
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async () => ({ status: 200, body: {} }),
  });

  const response = await fetch(`${baseUrl}/unknown`);

  assert.equal(response.status, 404);
});

test("HTTP server reports the login route unavailable until database configuration exists", async (t) => {
  const logs = [];
  const baseUrl = await startServer(t, {
    logger: { error(entry) { logs.push(entry); } },
    clinicLoginHandler: null,
  });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ loginId: "clinic-a", password: "secret" }),
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: { code: "SERVICE_UNAVAILABLE", message: "Login is unavailable" },
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 503);
});

test("HTTP server rejects cross-origin clinic login requests", async (t) => {
  let calls = 0;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async () => { calls += 1; return { status: 200, body: {} }; },
  });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://attacker.example",
    },
    body: JSON.stringify({ loginId: "clinic-a", password: "secret" }),
  });

  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test("HTTP server rejects clinic login requests without an Origin header", async (t) => {
  let calls = 0;
  const baseUrl = await startServer(t, {
    clinicLoginHandler: async () => { calls += 1; return { status: 200, body: {} }; },
  });

  const response = await fetch(`${baseUrl}/api/clinic/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ loginId: "clinic-a", password: "secret" }),
  });

  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});
