const { authorizeApiRequest } = require("../auth/authorize-api-request");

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

function createClinicReservationsHandler({ repository }) {
  return async function clinicReservationsHandler(request) {
    const session = authorizeApiRequest(request?.session, "clinic");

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
        body: { reservation: await repository.create(reservation, session.clinicId) },
      };
    }

    throw methodNotAllowed();
  };
}

module.exports = { createClinicReservationsHandler };
