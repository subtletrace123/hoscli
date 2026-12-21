const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { parsePagination } = require("./create-clinic-reservations-handler");
const { isCalendarDate, isReservationCategory, validateReservationSchedule } = require("./reservation-schedule");

function reservationNotFound() {
  const error = new Error("Reservation not found");
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
}

function invalidReservationStatus() {
  const error = new Error("Invalid reservation status");
  error.status = 400;
  error.code = "INVALID_RESERVATION_STATUS";
  return error;
}

function invalidReservation() {
  const error = new Error("Invalid reservation input");
  error.status = 400;
  error.code = "INVALID_RESERVATION";
  return error;
}

function invalidQueryParameter() {
  const error = new Error("Invalid reservation filter");
  error.status = 400;
  error.code = "INVALID_QUERY_PARAMETER";
  return error;
}

function reservationConflict() {
  const error = new Error("Reservation cannot be rescheduled");
  error.status = 409;
  error.code = "RESERVATION_NOT_RESCHEDULABLE";
  return error;
}

function methodNotAllowed() {
  const error = new Error("Method not allowed");
  error.status = 405;
  error.code = "METHOD_NOT_ALLOWED";
  return error;
}

function isReservationId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function createHospitalReservationsHandler({ repository, calendarRepository, now = () => new Date() }) {
  return async function hospitalReservationsHandler(request) {
    authorizeApiRequest(request?.session, "hospital");

    if (request.reservationId !== undefined) {
      if (!isReservationId(request.reservationId)) throw reservationNotFound();
      if (request.method !== "PATCH") throw methodNotAllowed();
      const actor = { role: request.session.role, accountId: request.session.accountId };
      if (request.body?.status === "cancelled") {
        if (Object.keys(request.body).length !== 1) throw invalidReservationStatus();
        const reservation = await repository.cancelForHospital(request.reservationId, actor);
        if (reservation === null) throw reservationNotFound();
        return { status: 200, body: { reservation } };
      }

      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)
        || Object.keys(body).length !== 2
        || !Object.hasOwn(body, "visitDate")
        || !Object.hasOwn(body, "visitTime")) {
        throw invalidReservation();
      }
      const previous = await repository.findForHospital(request.reservationId);
      if (previous === null) throw reservationNotFound();
      if (previous.status !== "confirmed") throw reservationConflict();

      const changes = { visitDate: body.visitDate, visitTime: body.visitTime };
      validateReservationSchedule({
        referralCategory: previous.referral_category,
        visitDate: changes.visitDate,
        visitTime: changes.visitTime,
      }, now());
      if (await calendarRepository?.isHospitalClosed(changes.visitDate)) throw invalidReservation();

      const reservation = await repository.rescheduleForHospital(request.reservationId, changes, actor);
      if (reservation === null) throw reservationConflict();
      return { status: 200, body: { reservation } };
    }

    if (request.method !== "GET") throw methodNotAllowed();
    const query = request?.query ?? {};
    const filters = parsePagination(query);
    if (query.date !== undefined) {
      if (!isCalendarDate(query.date)) throw invalidQueryParameter();
      filters.visitDate = query.date;
    }
    if (query.category !== undefined) {
      if (!isReservationCategory(query.category)) throw invalidQueryParameter();
      filters.referralCategory = query.category;
    }
    if (query.status !== undefined) {
      if (!["confirmed", "cancelled"].includes(query.status)) throw invalidQueryParameter();
      filters.status = query.status;
    }
    const reservations = await repository.listForHospital(filters);
    return { status: 200, body: { reservations } };
  };
}

module.exports = { createHospitalReservationsHandler };
