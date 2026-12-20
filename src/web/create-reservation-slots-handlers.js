const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { isCalendarDate, isReservationCategory } = require("./reservation-schedule");

function invalidSlot() {
  const error = new Error("Invalid reservation slot");
  error.status = 400;
  error.code = "INVALID_RESERVATION_SLOT";
  return error;
}

function methodNotAllowed() {
  const error = new Error("Method not allowed");
  error.status = 405;
  error.code = "METHOD_NOT_ALLOWED";
  return error;
}

function requireDate(value) {
  if (!isCalendarDate(value)) throw invalidSlot();
  return value;
}

function validateSlot(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalidSlot();
  const fields = ["visitDate", "visitTime", "referralCategory", "capacity"];
  if (Object.keys(body).length !== fields.length || fields.some((field) => !Object.hasOwn(body, field))) {
    throw invalidSlot();
  }
  if (!isCalendarDate(body.visitDate)) throw invalidSlot();
  if (typeof body.visitTime !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.visitTime)) throw invalidSlot();
  if (!isReservationCategory(body.referralCategory)) throw invalidSlot();
  if (!Number.isSafeInteger(body.capacity) || body.capacity < 0 || body.capacity > 2_147_483_647) throw invalidSlot();
  return {
    visitDate: body.visitDate,
    visitTime: body.visitTime,
    referralCategory: body.referralCategory,
    capacity: body.capacity,
  };
}

function createHospitalReservationSlotsHandler({ repository, calendarRepository }) {
  return async function hospitalReservationSlotsHandler(request) {
    authorizeApiRequest(request?.session, "hospital");
    if (request.method === "GET") {
      const date = requireDate(request.query?.date);
      return { status: 200, body: { slots: await repository.listForHospital(date) } };
    }
    if (request.method === "PUT") {
      const slot = validateSlot(request.body);
      if (slot.capacity > 0 && await calendarRepository?.isHospitalClosed(slot.visitDate)) throw invalidSlot();
      const savedSlot = await repository.setSlotForHospital(slot, {
        role: request.session.role,
        accountId: request.session.accountId,
      });
      return { status: 200, body: { slot: savedSlot } };
    }
    throw methodNotAllowed();
  };
}

function createClinicReservationSlotsHandler({ repository, calendarRepository }) {
  return async function clinicReservationSlotsHandler(request) {
    authorizeApiRequest(request?.session, "clinic");
    if (request.method !== "GET") throw methodNotAllowed();
    const date = requireDate(request.query?.date);
    if (await calendarRepository?.isHospitalClosed(date)) return { status: 200, body: { slots: [] } };
    return { status: 200, body: { slots: await repository.listAvailableSlotsForClinic(date) } };
  };
}

module.exports = {
  createHospitalReservationSlotsHandler,
  createClinicReservationSlotsHandler,
};
