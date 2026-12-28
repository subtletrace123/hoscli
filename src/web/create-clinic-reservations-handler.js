const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { getClinicReservation, updateClinicReservation } = require("../data/clinic-reservation-access");
const { isCalendarDate, validateReservationSchedule } = require("./reservation-schedule");

const DEFAULT_RESERVATION_PAGE_SIZE = 50;
const MAX_RESERVATION_PAGE_SIZE = 100;
const MAX_RESERVATION_OFFSET = 1_000_000;

function invalidReservation() {
  const error = new Error("Invalid reservation input");
  error.status = 400;
  error.code = "INVALID_RESERVATION";
  return error;
}

function validateReservation(body, now) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalidReservation();
  for (const field of ["patientName", "referralCategory", "visitTime"]) {
    if (typeof body[field] !== "string" || body[field].trim() === "") throw invalidReservation();
  }
  if (!isCalendarDate(body.birthDate)) throw invalidReservation();
  validateReservationSchedule(body, now);
  if (Object.hasOwn(body, "phoneNumber") && body.phoneNumber !== null && typeof body.phoneNumber !== "string") {
    throw invalidReservation();
  }
}

function invalidQueryParameter() {
  const error = new Error("Invalid reservation pagination");
  error.status = 400;
  error.code = "INVALID_QUERY_PARAMETER";
  return error;
}

function parsePagination(query = {}) {
  function readInteger(name, defaultValue, minimum, maximum) {
    const value = query[name];
    if (value === undefined) return defaultValue;
    if (typeof value !== "string" || !/^\d+$/.test(value)) throw invalidQueryParameter();

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
      throw invalidQueryParameter();
    }
    return parsed;
  }

  return {
    limit: readInteger("limit", DEFAULT_RESERVATION_PAGE_SIZE, 1, MAX_RESERVATION_PAGE_SIZE),
    offset: readInteger("offset", 0, 0, MAX_RESERVATION_OFFSET),
  };
}

function methodNotAllowed() {
  const error = new Error("Method not allowed");
  error.status = 405;
  error.code = "METHOD_NOT_ALLOWED";
  return error;
}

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

function reservationConflict() {
  const error = new Error("Reservation cannot be rescheduled");
  error.status = 409;
  error.code = "RESERVATION_NOT_RESCHEDULABLE";
  return error;
}

function isReservationId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function invalidIdempotencyKey() {
  const error = new Error("A valid idempotency key is required");
  error.status = 400;
  error.code = "INVALID_IDEMPOTENCY_KEY";
  return error;
}

function createClinicReservationsHandler({ repository, calendarRepository, now = () => new Date() }) {
  return async function clinicReservationsHandler(request) {
    const session = authorizeApiRequest(request?.session, "clinic");

    if (request.reservationId !== undefined) {
      if (!isReservationId(request.reservationId)) throw reservationNotFound();

      if (request.method === "GET") {
        const reservation = await getClinicReservation(session, request.reservationId, repository);
        if (reservation === null) throw reservationNotFound();
        return { status: 200, body: { reservation } };
      }

      if (request.method === "PATCH") {
        const body = request.body;
        if (body && typeof body === "object" && (Object.hasOwn(body, "visitDate") || Object.hasOwn(body, "visitTime"))) {
          if (Array.isArray(body) || Object.keys(body).length !== 2
            || !Object.hasOwn(body, "visitDate") || !Object.hasOwn(body, "visitTime")) {
            throw invalidReservation();
          }
          const previous = await repository.findById(request.reservationId, session.clinicId);
          if (previous === null || previous === undefined) throw reservationNotFound();
          if (previous.status !== "confirmed") throw reservationConflict();
          const changes = { visitDate: body.visitDate, visitTime: body.visitTime };
          validateReservationSchedule({
            referralCategory: previous.referral_category ?? previous.referralCategory,
            ...changes,
          }, now());
          if (await calendarRepository?.isHospitalClosed(changes.visitDate)) throw invalidReservation();
          const reservation = await repository.rescheduleForClinic(
            request.reservationId,
            changes,
            session.clinicId,
            { role: session.role, accountId: session.accountId },
          );
          if (reservation === null) throw reservationConflict();
          return { status: 200, body: { reservation } };
        }
        const status = request.body?.status;
        if (!["confirmed", "cancelled"].includes(status)) throw invalidReservationStatus();
        const reservation = await updateClinicReservation(
          session,
          request.reservationId,
          { status },
          repository,
          { role: session.role, accountId: session.accountId },
        );
        if (reservation === null) throw reservationNotFound();
        return { status: 200, body: { reservation } };
      }

      throw methodNotAllowed();
    }

    if (request.method === "GET") {
      const pagination = parsePagination(request.query);
      return {
        status: 200,
        body: { reservations: await repository.list(session.clinicId, pagination) },
      };
    }
    if (request.method === "POST") {
      const body = request.body;
      validateReservation(body, now());
      if (await calendarRepository?.isHospitalClosed(body.visitDate)) throw invalidReservation();
      const idempotencyKey = request.headers?.["idempotency-key"];
      if (!isReservationId(idempotencyKey)) throw invalidIdempotencyKey();
      const reservation = {};
      for (const field of ["patientName", "birthDate", "phoneNumber", "referralCategory", "visitDate", "visitTime"]) {
        if (Object.hasOwn(body, field)) reservation[field] = body[field];
      }
      return {
        status: 201,
        body: { reservation: await repository.create(reservation, session.clinicId, { role: session.role, accountId: session.accountId }, idempotencyKey) },
      };
    }

    throw methodNotAllowed();
  };
}

module.exports = { createClinicReservationsHandler, parsePagination, validateReservation };
