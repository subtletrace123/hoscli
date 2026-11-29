const {
  RESERVATIONS_BY_CLINIC_QUERY,
  RESERVATION_BY_ID_AND_CLINIC_QUERY,
  UPDATE_RESERVATION_STATUS_QUERY,
} = require("./reservation-queries");
const { queryOne } = require("./query-one");

function createSqlReservationRepository(db) {
  return {
    async list(clinicId) {
      const result = await db.query(RESERVATIONS_BY_CLINIC_QUERY, [clinicId]);
      return result.rows;
    },
    async findById(reservationId, clinicId) {
      return queryOne(db, RESERVATION_BY_ID_AND_CLINIC_QUERY, [
        reservationId,
        clinicId,
      ]);
    },
    async update(reservationId, changes, clinicId) {
      return queryOne(db, UPDATE_RESERVATION_STATUS_QUERY, [
        changes.status,
        reservationId,
        clinicId,
      ]);
    },
  };
}

module.exports = {
  createSqlReservationRepository,
  RESERVATIONS_BY_CLINIC_QUERY,
};
