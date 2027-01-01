const { createServer } = require("node:http");
const { randomUUID } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { createSecurityHeaders } = require("./create-security-headers");
const { createCachedReadinessCheck } = require("./create-cached-readiness-check");

const MAX_JSON_BODY_BYTES = 16 * 1024;
const defaultLogger = {
  error(entry) {
    console.error(JSON.stringify(entry));
  },
};
const STATIC_PAGES = new Map([
  ["/", { file: "index.html", contentType: "text/html; charset=utf-8" }],
  ["/clinic/login", { file: "index.html", contentType: "text/html; charset=utf-8" }],
  ["/hospital/login", { file: "hospital-login.html", contentType: "text/html; charset=utf-8" }],
  ["/clinic/password-change", { file: "clinic-password-change.html", contentType: "text/html; charset=utf-8" }],
  ["/clinic/reservations/new", { file: "clinic-reservation.html", contentType: "text/html; charset=utf-8" }],
  ["/clinic/reservations", { file: "clinic-reservations.html", contentType: "text/html; charset=utf-8" }],
  ["/hospital/reservation-slots", { file: "hospital-reservation-slots.html", contentType: "text/html; charset=utf-8" }],
  ["/hospital/reservations", { file: "hospital-reservations.html", contentType: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", contentType: "text/css; charset=utf-8" }],
  ["/clinic-reservation.js", { file: "clinic-reservation.js", contentType: "text/javascript; charset=utf-8" }],
  ["/clinic-reservations.js", { file: "clinic-reservations.js", contentType: "text/javascript; charset=utf-8" }],
  ["/hospital-reservation-slots.js", { file: "hospital-reservation-slots.js", contentType: "text/javascript; charset=utf-8" }],
  ["/hospital-reservations.js", { file: "hospital-reservations.js", contentType: "text/javascript; charset=utf-8" }],
  ["/clinic-login.js", { file: "clinic-login.js", contentType: "text/javascript; charset=utf-8" }],
  ["/hospital-login.js", { file: "hospital-login.js", contentType: "text/javascript; charset=utf-8" }],
  ["/clinic-password-change.js", { file: "clinic-password-change.js", contentType: "text/javascript; charset=utf-8" }],
]);
const SAFE_API_ROUTES = new Set([
  "/api/clinic/login",
  "/api/clinic/password-change",
  "/api/clinic/reservations",
  "/api/clinic/notifications",
  "/api/clinic/reservation-slots",
  "/api/hospital/login",
  "/api/hospital/reservations",
  "/api/hospital/reservation-slots",
  "/api/hospital/print-jobs/claim",
  "/api/admin/login",
  "/api/admin/calendar-closures",
]);

function createHttpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (status === 503) error.publicMessage = message;
  return error;
}

async function readJsonBody(request) {
  const contentType = request.headers["content-type"] ?? "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw createHttpError(415, "UNSUPPORTED_MEDIA_TYPE", "JSON is required");
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_JSON_BODY_BYTES) {
      throw createHttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    }
    chunks.push(chunk);
  }

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw createHttpError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw createHttpError(400, "INVALID_JSON", "Request body must be a JSON object");
  }
  return body;
}

function writeJson(response, status, body, headers = {}) {
  response.writeHead(status, {
    ...createSecurityHeaders(),
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function writeStatic(response, content, contentType) {
  response.writeHead(200, {
    ...createSecurityHeaders(),
    "cache-control": "no-store",
    "content-type": contentType,
  });
  response.end(content);
}

function errorStatus(error) {
  return error?.status === 503
    ? 503
    : Number.isInteger(error?.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
}

function writeError(response, error, headers = {}) {
  const status = errorStatus(error);
  const publicError = status === 500
    ? { code: "INTERNAL_ERROR", message: "Internal server error" }
    : status === 503
      ? {
        code: "SERVICE_UNAVAILABLE",
        message: typeof error.publicMessage === "string" ? error.publicMessage : "Service unavailable",
      }
      : {
        code: typeof error.code === "string" ? error.code : "REQUEST_REJECTED",
        message: typeof error.message === "string" ? error.message : "Request could not be processed",
      };
  writeJson(response, status, { error: publicError }, headers);
}

function safeLogToken(value, fallback) {
  return typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value) ? value : fallback;
}

function safeRouteName(pathname) {
  if (STATIC_PAGES.has(pathname) || SAFE_API_ROUTES.has(pathname)) return pathname;
  if (/^\/api\/clinic\/reservations\/[^/]+$/.test(pathname)) return "/api/clinic/reservations/:id";
  if (/^\/api\/clinic\/notifications\/[^/]+$/.test(pathname)) return "/api/clinic/notifications/:id";
  if (/^\/api\/hospital\/reservations\/[^/]+$/.test(pathname)) return "/api/hospital/reservations/:id";
  if (/^\/api\/hospital\/print-jobs\/[^/]+\/slip$/.test(pathname)) return "/api/hospital/print-jobs/:id/slip";
  if (/^\/api\/hospital\/print-jobs\/[^/]+$/.test(pathname)) return "/api/hospital/print-jobs/:id";
  if (/^\/api\/admin\/calendar-closures\/[^/]+$/.test(pathname)) return "/api/admin/calendar-closures/:date";
  if (pathname === "/healthz") return pathname;
  return "unmatched";
}

function logServerError(logger, request, requestId, pathname, error, status) {
  try {
    logger?.error?.({
      event: "http_server_error",
      timestamp: new Date().toISOString(),
      requestId,
      method: request.method,
      route: safeRouteName(pathname),
      status,
      errorName: /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(error?.name ?? "") ? error.name : "Error",
      errorCode: safeLogToken(error?.code, "UNCLASSIFIED"),
    });
  } catch {
    // Logging must not prevent the request from receiving its safe error response.
  }
}

function hasSameOrigin(request) {
  const originHeader = request.headers.origin;
  const hostHeader = request.headers.host;
  if (typeof originHeader !== "string" || typeof hostHeader !== "string") return false;

  try {
    const origin = new URL(originHeader);
    return (
      ["http:", "https:"].includes(origin.protocol) &&
      origin.origin === originHeader &&
      origin.host.toLowerCase() === hostHeader.toLowerCase()
    );
  } catch {
    return false;
  }
}

function createAppHttpServer({
  clinicLoginHandler,
  clinicReservationsHandler = null,
  clinicNotificationsHandler = null,
  hospitalReservationsHandler = null,
  hospitalPrintJobsHandler = null,
  hospitalReservationSlotsHandler = null,
  clinicReservationSlotsHandler = null,
  passwordChangeHandler = null,
  hospitalLoginHandler = null,
  adminLoginHandler = null,
  adminCalendarClosuresHandler = null,
  readinessCheck = async () => false,
  logger = defaultLogger,
}) {
  const checkReadiness = createCachedReadinessCheck(readinessCheck);

  return createServer(async (request, response) => {
    const requestId = randomUUID();
    let requestUrl;
    try {
      requestUrl = new URL(request.url, "http://localhost");
    } catch {
      writeError(response, createHttpError(400, "INVALID_URL", "Invalid request URL"));
      return;
    }
    const pathname = requestUrl.pathname;

    const staticAsset = STATIC_PAGES.get(pathname);
    if (staticAsset) {
      if (request.method !== "GET") {
        response.setHeader("allow", "GET");
        writeError(response, createHttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"));
        return;
      }
      try {
        const content = await readFile(path.join(__dirname, "..", "..", "dist", staticAsset.file), "utf8");
        writeStatic(response, content, staticAsset.contentType);
      } catch (error) {
        const unavailable = createHttpError(503, "SERVICE_UNAVAILABLE", "Page is unavailable");
        logServerError(logger, request, requestId, pathname, error, 503);
        writeError(response, unavailable, { "x-request-id": requestId });
      }
      return;
    }

    if (pathname === "/healthz") {
      if (request.method !== "GET") {
        response.setHeader("allow", "GET");
        writeError(response, createHttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"));
        return;
      }
      writeJson(response, 200, { status: "ok" });
      return;
    }

    if (pathname === "/readyz") {
      if (request.method !== "GET") {
        response.setHeader("allow", "GET");
        writeError(response, createHttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"));
        return;
      }
      try {
        if (await checkReadiness()) {
          writeJson(response, 200, { status: "ready" });
          return;
        }
      } catch {
        // Keep database details out of the public readiness response.
      }
      writeJson(response, 503, {
        error: { code: "SERVICE_UNAVAILABLE", message: "Service is not ready" },
      });
      return;
    }

    const isClinicLogin = pathname === "/api/clinic/login";
    const isClinicPasswordChange = pathname === "/api/clinic/password-change";
    const isHospitalLogin = pathname === "/api/hospital/login";
    const isHospitalReservations = pathname === "/api/hospital/reservations";
    const isHospitalPrintJobClaim = pathname === "/api/hospital/print-jobs/claim";
    const hospitalPrintJobSlipPath = pathname.match(/^\/api\/hospital\/print-jobs\/([^/]+)\/slip$/);
    const hospitalPrintJobPath = pathname.match(/^\/api\/hospital\/print-jobs\/([^/]+)$/);
    const isHospitalReservationSlots = pathname === "/api/hospital/reservation-slots";
    const isClinicReservationSlots = pathname === "/api/clinic/reservation-slots";
    const isAdminLogin = pathname === "/api/admin/login";
    const isClinicReservations = pathname === "/api/clinic/reservations";
    const isClinicNotifications = pathname === "/api/clinic/notifications";
    const clinicNotificationItemPath = pathname.match(/^\/api\/clinic\/notifications\/([^/]+)$/);
    const hospitalReservationItemPath = pathname.match(/^\/api\/hospital\/reservations\/([^/]+)$/);
    const isAdminCalendarClosures = pathname === "/api/admin/calendar-closures";
    const closureItemPath = pathname.match(/^\/api\/admin\/calendar-closures\/([^/]+)$/);
    let calendarDate;
    if (closureItemPath) {
      try {
        calendarDate = decodeURIComponent(closureItemPath[1]);
      } catch {
        writeError(response, createHttpError(400, "INVALID_URL", "Invalid request URL"));
        return;
      }
    }
    const isAdminCalendarClosureItem = Boolean(closureItemPath);
    const clinicReservationItemPath = pathname.match(/^\/api\/clinic\/reservations\/([^/]+)$/);
    let notificationId;
    if (clinicNotificationItemPath) {
      try {
        notificationId = decodeURIComponent(clinicNotificationItemPath[1]);
      } catch {
        writeError(response, createHttpError(400, "INVALID_URL", "Invalid request URL"));
        return;
      }
    }
    const reservationItemPath = clinicReservationItemPath ?? hospitalReservationItemPath;
    let reservationId;
    if (reservationItemPath) {
      try {
        reservationId = decodeURIComponent(reservationItemPath[1]);
      } catch {
        writeError(response, createHttpError(400, "INVALID_URL", "Invalid request URL"));
        return;
      }
    }
    const isClinicReservationItem = Boolean(clinicReservationItemPath);
    const isHospitalReservationItem = Boolean(hospitalReservationItemPath);
    const hospitalPrintJobItemPath = hospitalPrintJobSlipPath ?? hospitalPrintJobPath;
    let printJobId;
    if (hospitalPrintJobItemPath) {
      try {
        printJobId = decodeURIComponent(hospitalPrintJobItemPath[1]);
      } catch {
        writeError(response, createHttpError(400, "INVALID_URL", "Invalid request URL"));
        return;
      }
    }
    const route = isClinicLogin
      ? { handler: clinicLoginHandler, methods: ["POST"], unavailableMessage: "Login is unavailable" }
      : isClinicPasswordChange
        ? { handler: passwordChangeHandler, methods: ["POST"], unavailableMessage: "Password change is unavailable" }
      : isHospitalLogin
        ? { handler: hospitalLoginHandler, methods: ["POST"], unavailableMessage: "Hospital login is unavailable" }
        : isHospitalPrintJobClaim
          ? { handler: hospitalPrintJobsHandler, methods: ["POST"], unavailableMessage: "Hospital print jobs are unavailable" }
          : hospitalPrintJobSlipPath
            ? { handler: hospitalPrintJobsHandler, methods: ["GET"], unavailableMessage: "Hospital print jobs are unavailable" }
            : hospitalPrintJobPath
              ? { handler: hospitalPrintJobsHandler, methods: ["PATCH"], unavailableMessage: "Hospital print jobs are unavailable" }
        : isHospitalReservationItem
          ? { handler: hospitalReservationsHandler, methods: ["PATCH"], unavailableMessage: "Hospital reservations are unavailable" }
          : isHospitalReservationSlots
            ? { handler: hospitalReservationSlotsHandler, methods: ["GET", "PUT"], unavailableMessage: "Hospital reservation slots are unavailable" }
            : isClinicReservationSlots
              ? { handler: clinicReservationSlotsHandler, methods: ["GET"], unavailableMessage: "Reservation slots are unavailable" }
          : isHospitalReservations
            ? { handler: hospitalReservationsHandler, methods: ["GET"], unavailableMessage: "Hospital reservations are unavailable" }
        : isAdminLogin
        ? { handler: adminLoginHandler, methods: ["POST"], unavailableMessage: "Admin login is unavailable" }
        : isAdminCalendarClosureItem
          ? { handler: adminCalendarClosuresHandler, methods: ["DELETE"], unavailableMessage: "Calendar closures are unavailable" }
          : isAdminCalendarClosures
            ? { handler: adminCalendarClosuresHandler, methods: ["GET", "POST"], unavailableMessage: "Calendar closures are unavailable" }
            : clinicNotificationItemPath
              ? { handler: clinicNotificationsHandler, methods: ["PATCH"], unavailableMessage: "Clinic notifications are unavailable" }
              : isClinicNotifications
                ? { handler: clinicNotificationsHandler, methods: ["GET"], unavailableMessage: "Clinic notifications are unavailable" }
            : isClinicReservationItem
              ? { handler: clinicReservationsHandler, methods: ["GET", "PATCH"], unavailableMessage: "Reservations are unavailable" }
              : isClinicReservations
                ? { handler: clinicReservationsHandler, methods: ["GET", "POST"], unavailableMessage: "Reservations are unavailable" }
                : null;
    if (!route) {
      writeJson(response, 404, { error: { code: "NOT_FOUND", message: "Not Found" } });
      return;
    }
    if (!route.methods.includes(request.method)) {
      response.setHeader("allow", route.methods.join(", "));
      writeError(response, createHttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"));
      return;
    }
    const { handler } = route;
    if (typeof handler !== "function") {
      const unavailable = createHttpError(503, "SERVICE_UNAVAILABLE", route.unavailableMessage);
      logServerError(logger, request, requestId, pathname, unavailable, 503);
      writeError(response, unavailable, { "x-request-id": requestId });
      return;
    }

    try {
      if (request.method !== "GET" && !hasSameOrigin(request)) {
        throw createHttpError(403, "CSRF_INVALID", "Cross-origin request rejected");
      }
      const body = request.method === "GET" || request.method === "DELETE"
        ? undefined
        : await readJsonBody(request);
      const result = await handler({
        method: request.method,
        path: pathname,
        query: Object.fromEntries(requestUrl.searchParams.entries()),
        headers: request.headers,
        body,
        reservationId,
        printJobId: isHospitalPrintJobClaim ? undefined : printJobId,
        action: isHospitalPrintJobClaim ? "claim" : hospitalPrintJobSlipPath ? "slip" : hospitalPrintJobPath ? "result" : undefined,
        notificationId,
        calendarDate,
      });
      const headers = { ...result.headers };
      if (result.setCookie) headers["set-cookie"] = result.setCookie;
      if (result.contentType) {
        response.writeHead(result.status, {
          ...createSecurityHeaders(),
          "cache-control": "no-store",
          "content-type": result.contentType,
          ...headers,
        });
        response.end(String(result.body ?? ""));
        return;
      }
      writeJson(response, result.status, result.body ?? {}, headers);
    } catch (error) {
      const status = errorStatus(error);
      if (status >= 500) {
        logServerError(logger, request, requestId, pathname, error, status);
        writeError(response, error, { "x-request-id": requestId });
      } else {
        writeError(response, error);
      }
    }
  });
}

module.exports = { createAppHttpServer, MAX_JSON_BODY_BYTES };
