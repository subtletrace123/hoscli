const {
  RESERVATIONS_BY_CLINIC_QUERY,
  CREATE_RESERVATION_QUERY,
  RESERVATION_BY_ID_AND_CLINIC_QUERY,
  UPDATE_RESERVATION_STATUS_QUERY,
} = require("./reservation-queries");
const { queryOne } = require("./query-one");
const { withClinicRlsScope } = require("./with-clinic-rls-scope");

function createSqlReservationRepository(db) {
  return {
    async create(reservation, clinicId) {
      return withClinicRlsScope(db, clinicId, (client) =>
        queryOne(client, CREATE_RESERVATION_QUERY, [
          clinicId,
          reservation.patientName,
          reservation.birthDate,
          reservation.phoneNumber,
          reservation.referralCategory,
          reservation.visitDate,
          reservation.visitTime,
        ]),
      );
    },
    async list(clinicId, pagination = {}) {
      const limit = pagination.limit ?? 100;
      const offset = pagination.offset ?? 0;
      return withClinicRlsScope(db, clinicId, async (client) => {
        const result = await client.query(RESERVATIONS_BY_CLINIC_QUERY, [clinicId, limit, offset]);
        return result.rows;
      });
    },
    async findById(reservationId, clinicId) {
      return withClinicRlsScope(db, clinicId, (client) =>
        queryOne(client, RESERVATION_BY_ID_AND_CLINIC_QUERY, [
          reservationId,
          clinicId,
        ]),
      );
    },
    async update(reservationId, changes, clinicId) {
      return withClinicRlsScope(db, clinicId, (client) =>
        queryOne(client, UPDATE_RESERVATION_STATUS_QUERY, [
          changes.status,
          reservationId,
          clinicId,
        ]),
      );
    },
  };
}

module.exports = {
  createSqlReservationRepository,
  RESERVATIONS_BY_CLINIC_QUERY,
};
