const RESERVATIONS_BY_CLINIC_QUERY =
  "SELECT id, reservation_number, patient_name, referral_category, visit_date::text AS visit_date, visit_time, status FROM reservations WHERE clinic_id = $1 ORDER BY visit_date, visit_time, id LIMIT $2 OFFSET $3";
const RESERVATIONS_FOR_HOSPITAL_QUERY =
  `SELECT reservations.id, reservations.patient_name, reservations.referral_category,
          reservations.visit_date::text AS visit_date, reservations.visit_time, reservations.status,
          clinics.name AS clinic_name
   FROM reservations JOIN clinics ON clinics.id = reservations.clinic_id
   WHERE ($1::date IS NULL OR reservations.visit_date = $1)
     AND ($2::text IS NULL OR reservations.referral_category = $2)
     AND ($3::text IS NULL OR reservations.status = $3)
   ORDER BY reservations.visit_date, reservations.visit_time, reservations.id
   LIMIT $4 OFFSET $5`;
const CREATE_RESERVATION_QUERY =
  "WITH next_number AS (INSERT INTO clinic_reservation_counters (clinic_id, last_number) VALUES ($1, 1) ON CONFLICT (clinic_id) DO UPDATE SET last_number = clinic_reservation_counters.last_number + 1, updated_at = now() RETURNING last_number) INSERT INTO reservations (clinic_id, reservation_number, patient_name, birth_date, phone_number, referral_category, visit_date, visit_time, idempotency_key) SELECT $1, 'R-' || lpad(next_number.last_number::text, 6, '0'), $2, $3, $4, $5, $6, $7, $8 FROM next_number RETURNING *";
const RESERVATION_BY_IDEMPOTENCY_KEY_QUERY =
  "SELECT *, birth_date::text AS birth_date, visit_date::text AS visit_date, visit_time::text AS visit_time FROM reservations WHERE clinic_id = $1 AND idempotency_key = $2";
const RESERVATION_BY_ID_AND_CLINIC_QUERY =
  "SELECT * FROM reservations WHERE id = $1 AND clinic_id = $2";
const RESERVATION_BY_ID_QUERY = "SELECT * FROM reservations WHERE id = $1";
const UPDATE_RESERVATION_STATUS_QUERY =
  "UPDATE reservations SET status = $1 WHERE id = $2 AND clinic_id = $3 RETURNING *";
const RESCHEDULE_RESERVATION_QUERY =
  "UPDATE reservations SET visit_date = $1, visit_time = $2 WHERE id = $3 AND clinic_id = $4 AND status = 'confirmed' RETURNING id, clinic_id, referral_category, visit_date::text AS visit_date, visit_time, status";

module.exports = {
  RESERVATIONS_BY_CLINIC_QUERY,
  RESERVATIONS_FOR_HOSPITAL_QUERY,
  CREATE_RESERVATION_QUERY,
  RESERVATION_BY_IDEMPOTENCY_KEY_QUERY,
  RESERVATION_BY_ID_AND_CLINIC_QUERY,
  RESERVATION_BY_ID_QUERY,
  UPDATE_RESERVATION_STATUS_QUERY,
  RESCHEDULE_RESERVATION_QUERY,
};
