const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { getClinicReservation, updateClinicReservation } = require("../data/clinic-reservation-access");

const DEFAULT_RESERVATION_PAGE_SIZE = 50;
const MAX_RESERVATION_PAGE_SIZE = 100;
const MAX_RESERVATION_OFFSET = 1_000_000;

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

function isReservationId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function createClinicReservationsHandler({ repository }) {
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
      const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
        ? request.body
        : {};
      const reservation = {};
      for (const field of ["patientName", "birthDate", "phoneNumber", "referralCategory", "visitDate", "visitTime"]) {
        if (Object.hasOwn(body, field)) reservation[field] = body[field];
      }
      return {
        status: 201,
        body: { reservation: await repository.create(reservation, session.clinicId, { role: session.role, accountId: session.accountId }) },
      };
    }

    throw methodNotAllowed();
  };
}

module.exports = { createClinicReservationsHandler };
