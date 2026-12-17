const {
  RESERVATIONS_BY_CLINIC_QUERY,
  RESERVATIONS_FOR_HOSPITAL_QUERY,
  CREATE_RESERVATION_QUERY,
  RESERVATION_BY_ID_AND_CLINIC_QUERY,
  RESERVATION_BY_ID_QUERY,
  UPDATE_RESERVATION_STATUS_QUERY,
} = require("./reservation-queries");
const { queryOne } = require("./query-one");
const { withClinicRlsScope } = require("./with-clinic-rls-scope");
const { withHospitalRlsScope } = require("./with-hospital-rls-scope");

async function insertReservationEvent(client, {
  reservationId,
  clinicId,
  eventType,
  actor = {},
  previousValues = null,
  newValues,
}) {
  await client.query(
    `INSERT INTO reservation_events
      (reservation_id, clinic_id, event_type, changed_by_role, changed_by_account_id, previous_values, new_values)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [reservationId, clinicId, eventType, actor.role ?? "clinic", actor.accountId ?? null,
      previousValues === null ? null : JSON.stringify(previousValues), JSON.stringify(newValues)],
  );
}

function createSqlReservationRepository(db) {
  return {
    async create(reservation, clinicId, actor = {}) {
      return withClinicRlsScope(db, clinicId, async (client) => {
        const created = await queryOne(client, CREATE_RESERVATION_QUERY, [
          clinicId,
          reservation.patientName,
          reservation.birthDate,
          reservation.phoneNumber,
          reservation.referralCategory,
          reservation.visitDate,
          reservation.visitTime,
        ]);
        await insertReservationEvent(client, {
          reservationId: created.id,
          clinicId,
          eventType: "created",
          actor,
          newValues: { status: created.status },
        });
        return created;
      });
    },
    async list(clinicId, pagination = {}) {
      const limit = pagination.limit ?? 100;
      const offset = pagination.offset ?? 0;
      return withClinicRlsScope(db, clinicId, async (client) => {
        const result = await client.query(RESERVATIONS_BY_CLINIC_QUERY, [clinicId, limit, offset]);
        return result.rows;
      });
    },
    async listForHospital(pagination = {}) {
      const limit = pagination.limit ?? 100;
      const offset = pagination.offset ?? 0;
      return withHospitalRlsScope(db, async (client) => {
        const result = await client.query(RESERVATIONS_FOR_HOSPITAL_QUERY, [limit, offset]);
        return result.rows;
      });
    },
    async cancelForHospital(reservationId, actor = {}) {
      return withHospitalRlsScope(db, async (client) => {
        const previous = await queryOne(
          client,
          `${RESERVATION_BY_ID_QUERY} FOR UPDATE`,
          [reservationId],
        );
        if (!previous || previous.status === "cancelled") return previous;

        await client.query("SELECT set_config('app.clinic_id', $1, true)", [previous.clinic_id]);
        const updated = await queryOne(client, UPDATE_RESERVATION_STATUS_QUERY, [
          "cancelled",
          reservationId,
          previous.clinic_id,
        ]);
        await insertReservationEvent(client, {
          reservationId,
          clinicId: previous.clinic_id,
          eventType: "cancelled",
          actor,
          previousValues: { status: previous.status },
          newValues: { status: updated.status },
        });
        return updated;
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
    async update(reservationId, changes, clinicId, actor = {}) {
      return withClinicRlsScope(db, clinicId, async (client) => {
        const previous = await queryOne(client, `${RESERVATION_BY_ID_AND_CLINIC_QUERY} FOR UPDATE`, [reservationId, clinicId]);
        if (!previous) return null;
        const updated = await queryOne(client, UPDATE_RESERVATION_STATUS_QUERY, [
          changes.status,
          reservationId,
          clinicId,
        ]);
        await insertReservationEvent(client, {
          reservationId,
          clinicId,
          eventType: changes.status === "cancelled" ? "cancelled" : "updated",
          actor,
          previousValues: { status: previous.status },
          newValues: { status: updated.status },
        });
        return updated;
      });
    },
  };
}

module.exports = {
  createSqlReservationRepository,
  RESERVATIONS_BY_CLINIC_QUERY,
};
