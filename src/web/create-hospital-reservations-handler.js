const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { parsePagination } = require("./create-clinic-reservations-handler");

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

function methodNotAllowed() {
  const error = new Error("Method not allowed");
  error.status = 405;
  error.code = "METHOD_NOT_ALLOWED";
  return error;
}

function isReservationId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function createHospitalReservationsHandler({ repository }) {
  return async function hospitalReservationsHandler(request) {
    authorizeApiRequest(request?.session, "hospital");

    if (request.reservationId !== undefined) {
      if (!isReservationId(request.reservationId)) throw reservationNotFound();
      if (request.method !== "PATCH") throw methodNotAllowed();
      if (request.body?.status !== "cancelled") throw invalidReservationStatus();
      const reservation = await repository.cancelForHospital(request.reservationId, {
        role: request.session.role,
        accountId: request.session.accountId,
      });
      if (reservation === null) throw reservationNotFound();
      return { status: 200, body: { reservation } };
    }

    if (request.method !== "GET") throw methodNotAllowed();
    const pagination = parsePagination(request?.query);
    const reservations = await repository.listForHospital(pagination);
    return { status: 200, body: { reservations } };
  };
}

module.exports = { createHospitalReservationsHandler };
