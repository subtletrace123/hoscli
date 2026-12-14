const { authorizeApiRequest } = require("../auth/authorize-api-request");

function invalidCalendarClosure() {
  const error = new Error("Invalid calendar closure");
  error.status = 400;
  error.code = "INVALID_CALENDAR_CLOSURE";
  return error;
}

function closureConflict() {
  const error = new Error("Calendar closure already exists");
  error.status = 409;
  error.code = "CALENDAR_CLOSURE_EXISTS";
  return error;
}

function closureNotFound() {
  const error = new Error("Calendar closure not found");
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
}

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function createCalendarClosureHandler({ repository, now = () => new Date() }) {
  return async function calendarClosureHandler(request) {
    const session = authorizeApiRequest(request?.session, "admin");

    if (request.method === "GET") {
      return {
        status: 200,
        body: { closures: await repository.listHospitalClosures() },
      };
    }

    if (request.method === "POST") {
      const { calendarDate, reason } = request.body ?? {};
      if (!isCalendarDate(calendarDate) || typeof reason !== "string" || reason.trim() === "" || reason.trim().length > 200) {
        throw invalidCalendarClosure();
      }
      const closure = await repository.addHospitalClosure(
        calendarDate,
        reason.trim(),
        { accountId: session.accountId, role: session.role },
        now(),
      );
      if (closure === null) throw closureConflict();
      return { status: 201, body: { closure } };
    }

    if (request.method === "DELETE") {
      const { calendarDate } = request;
      if (!isCalendarDate(calendarDate)) throw invalidCalendarClosure();
      const closure = await repository.removeHospitalClosure(
        calendarDate,
        { accountId: session.accountId, role: session.role },
        now(),
      );
      if (closure === null) throw closureNotFound();
      return { status: 200, body: { closure } };
    }

    const error = new Error("Method not allowed");
    error.status = 405;
    error.code = "METHOD_NOT_ALLOWED";
    throw error;
  };
}

module.exports = { createCalendarClosureHandler };
