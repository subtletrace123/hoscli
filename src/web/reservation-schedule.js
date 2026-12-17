const { isJapaneseNationalHoliday } = require("../calendar/is-japanese-national-holiday");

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

function validateReservationSchedule(reservation, now) {
  if (
    !RESERVATION_CATEGORIES.has(reservation?.referralCategory) ||
    !isCalendarDate(reservation?.visitDate) ||
    typeof reservation?.visitTime !== "string" ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(reservation.visitTime) ||
    !isAvailableReservationSlot(reservation, now)
  ) {
    throw invalidReservation();
  }
}

module.exports = { isCalendarDate, validateReservationSchedule };
