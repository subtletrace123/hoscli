const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { getClinicReservation, updateClinicReservation } = require("../data/clinic-reservation-access");
const { isJapaneseNationalHoliday } = require("../calendar/is-japanese-national-holiday");

const DEFAULT_RESERVATION_PAGE_SIZE = 50;
const MAX_RESERVATION_PAGE_SIZE = 100;
const MAX_RESERVATION_OFFSET = 1_000_000;
const MAX_RESERVATION_DAYS_AHEAD = 30;
const NEXT_DAY_RESERVATION_CUTOFF_JST = "21:30:00+09:00";
const RESERVATION_CATEGORIES = new Set(["胃", "大腸", "胆嚢", "ヘルニア", "肛門", "乳腺", "その他"]);
const BREAST_CATEGORY = "乳腺";
const LIMITED_WEEKDAYS = new Set([2, 4]);
const STANDARD_WEEKDAYS = new Set([1, 3, 5, 6]);
const STANDARD_VISIT_TIMES = new Set(["09:30", "11:30"]);
const TOKYO_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function invalidReservation() {
  const error = new Error("Invalid reservation input");
  error.status = 400;
  error.code = "INVALID_RESERVATION";
  return error;
}

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function japanDate(date) {
  const parts = TOKYO_DATE_FORMATTER.formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isAvailableReservationSlot(body, now) {
  const todayInJapan = japanDate(now);
  const today = Date.parse(`${todayInJapan}T00:00:00.000Z`);
  const visitDay = Date.parse(`${body.visitDate}T00:00:00.000Z`);
  const daysAhead = (visitDay - today) / 86_400_000;
  if (daysAhead < 1 || daysAhead > MAX_RESERVATION_DAYS_AHEAD) return false;
  const nextDayCutoff = Date.parse(`${todayInJapan}T${NEXT_DAY_RESERVATION_CUTOFF_JST}`);
  if (daysAhead === 1 && now.getTime() > nextDayCutoff) return false;

  const weekday = new Date(visitDay).getUTCDay();
  if (weekday === 0 || isJapaneseNationalHoliday(body.visitDate)) return false;

  if (body.referralCategory === BREAST_CATEGORY) {
    return LIMITED_WEEKDAYS.has(weekday) && body.visitTime === "09:30";
  }
  if (LIMITED_WEEKDAYS.has(weekday)) return body.visitTime === "09:30";
  return STANDARD_WEEKDAYS.has(weekday) && STANDARD_VISIT_TIMES.has(body.visitTime);
}

function validateReservation(body, now) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalidReservation();
  for (const field of ["patientName", "referralCategory", "visitTime"]) {
    if (typeof body[field] !== "string" || body[field].trim() === "") throw invalidReservation();
  }
  if (!isCalendarDate(body.birthDate) || !isCalendarDate(body.visitDate)) throw invalidReservation();
  if (!RESERVATION_CATEGORIES.has(body.referralCategory)) throw invalidReservation();
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.visitTime)) throw invalidReservation();
  if (!isAvailableReservationSlot(body, now)) throw invalidReservation();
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

function isReservationId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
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

module.exports = { createClinicReservationsHandler, parsePagination };
