const assert = require("node:assert/strict");
const test = require("node:test");

const {
  RESERVATIONS_BY_CLINIC_QUERY,
  RESERVATIONS_FOR_HOSPITAL_QUERY,
  RESCHEDULE_RESERVATION_QUERY,
  RESERVATION_BY_ID_AND_CLINIC_QUERY,
  UPDATE_RESERVATION_STATUS_QUERY,
} = require("../src/data/reservation-queries");

test("医院別予約一覧クエリを定数で管理する", () => {
  assert.match(
    RESERVATIONS_BY_CLINIC_QUERY,
    /SELECT\s+id,\s*reservation_number,\s*patient_name,\s*referral_category,\s*visit_date::text\s+AS\s+visit_date,\s*visit_time,\s*status\s+FROM\s+reservations\s+WHERE\s+clinic_id\s*=\s*\$1/i,
  );
  assert.doesNotMatch(RESERVATIONS_BY_CLINIC_QUERY, /birth_date|phone_number/i);
});

test("reservation list and reschedule queries serialize dates without timezone conversion", () => {
  assert.match(RESERVATIONS_FOR_HOSPITAL_QUERY, /visit_date::text\s+AS\s+visit_date/i);
  assert.match(RESCHEDULE_RESERVATION_QUERY, /RETURNING[\s\S]*visit_date::text\s+AS\s+visit_date/i);
  assert.doesNotMatch(RESCHEDULE_RESERVATION_QUERY, /birth_date|phone_number/i);
});

test("医院別予約取得クエリを定数で管理する", () => {
  assert.match(
    RESERVATION_BY_ID_AND_CLINIC_QUERY,
    /WHERE\s+id\s*=\s*\$1\s+AND\s+clinic_id\s*=\s*\$2/i,
  );
});

test("医院別予約更新クエリを定数で管理する", () => {
  assert.match(
    UPDATE_RESERVATION_STATUS_QUERY,
    /UPDATE\s+reservations\s+SET\s+status\s*=\s*\$1[\s\S]*WHERE\s+id\s*=\s*\$2\s+AND\s+clinic_id\s*=\s*\$3/i,
  );
});
