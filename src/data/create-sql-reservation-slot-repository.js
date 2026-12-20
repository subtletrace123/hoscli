const { queryOne } = require("./query-one");
const { withHospitalRlsScope } = require("./with-hospital-rls-scope");

const AVAILABLE_SLOTS_FOR_CLINIC_QUERY = `
  SELECT visit_date, visit_time, referral_category, capacity, reserved_count,
    capacity - reserved_count AS remaining_capacity
  FROM reservation_slots
  WHERE visit_date = $1 AND capacity > reserved_count
  ORDER BY visit_time, referral_category
`;
const SLOTS_FOR_HOSPITAL_QUERY = `
  SELECT visit_date, visit_time, referral_category, capacity, reserved_count,
    GREATEST(capacity - reserved_count, 0) AS remaining_capacity
  FROM reservation_slots
  WHERE visit_date = $1
  ORDER BY visit_time, referral_category
`;
const SLOT_RESERVED_COUNT_QUERY = `
  SELECT reserved_count FROM reservation_slots
  WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3
  FOR UPDATE
`;
const COUNT_EXISTING_RESERVATIONS_QUERY = `
  SELECT COUNT(*)::int AS reserved_count FROM reservations
  WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3 AND status = 'confirmed'
`;
const UPSERT_SLOT_QUERY = `
  INSERT INTO reservation_slots
    (visit_date, visit_time, referral_category, capacity, reserved_count, configured_by_account_id)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (visit_date, visit_time, referral_category)
  DO UPDATE SET capacity = EXCLUDED.capacity,
    configured_by_account_id = EXCLUDED.configured_by_account_id,
    updated_at = now()
  RETURNING visit_date, visit_time, referral_category, capacity, reserved_count
`;
const RESERVE_SLOT_QUERY = `
  UPDATE reservation_slots
  SET reserved_count = reserved_count + 1, updated_at = now()
  WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3
    AND capacity > reserved_count
  RETURNING reserved_count
`;
const RELEASE_SLOT_QUERY = `
  UPDATE reservation_slots
  SET reserved_count = reserved_count - 1, updated_at = now()
  WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3
    AND reserved_count > 0
  RETURNING reserved_count
`;

function capacityConflict() {
  const error = new Error("Capacity cannot be lower than confirmed reservations");
  error.status = 409;
  error.code = "SLOT_CAPACITY_BELOW_BOOKED";
  return error;
}

function slotUnavailable() {
  const error = new Error("Reservation slot is full or unavailable");
  error.status = 409;
  error.code = "RESERVATION_SLOT_UNAVAILABLE";
  return error;
}

function slotValues(slot) {
  return [slot.visitDate ?? slot.visit_date, slot.visitTime ?? slot.visit_time, slot.referralCategory ?? slot.referral_category];
}

async function reserveSlot(client, slot) {
  const result = await client.query(RESERVE_SLOT_QUERY, slotValues(slot));
  if (result.rows.length === 0) throw slotUnavailable();
  return result.rows[0];
}

async function releaseSlot(client, slot) {
  const result = await client.query(RELEASE_SLOT_QUERY, slotValues(slot));
  return result.rows[0] ?? null;
}

function createSqlReservationSlotRepository(db) {
  return {
    async listForHospital(visitDate) {
      return withHospitalRlsScope(db, async (client) => {
        const result = await client.query(SLOTS_FOR_HOSPITAL_QUERY, [visitDate]);
        return result.rows;
      });
    },
    async listAvailableSlotsForClinic(visitDate) {
      const result = await db.query(AVAILABLE_SLOTS_FOR_CLINIC_QUERY, [visitDate]);
      return result.rows;
    },
    async setSlotForHospital(slot, actor) {
      return withHospitalRlsScope(db, async (client) => {
        const keys = slotValues(slot);
        const existing = await queryOne(client, SLOT_RESERVED_COUNT_QUERY, keys);
        let reservedCount = existing?.reserved_count;
        if (reservedCount === undefined) {
          const reservations = await queryOne(client, COUNT_EXISTING_RESERVATIONS_QUERY, keys);
          reservedCount = reservations.reserved_count;
        }
        if (slot.capacity > 0 && slot.capacity < reservedCount) throw capacityConflict();

        return queryOne(client, UPSERT_SLOT_QUERY, [
          ...keys,
          slot.capacity,
          reservedCount,
          actor.accountId,
        ]);
      });
    },
  };
}

module.exports = { createSqlReservationSlotRepository, reserveSlot, releaseSlot };
