const {
  RESERVATIONS_BY_CLINIC_QUERY,
  RESERVATIONS_FOR_HOSPITAL_QUERY,
  CREATE_RESERVATION_QUERY,
  RESERVATION_BY_IDEMPOTENCY_KEY_QUERY,
  RESERVATION_BY_ID_AND_CLINIC_QUERY,
  RESERVATION_BY_ID_QUERY,
  UPDATE_RESERVATION_STATUS_QUERY,
  RESCHEDULE_RESERVATION_QUERY,
} = require("./reservation-queries");
const { queryOne } = require("./query-one");
const { withClinicRlsScope } = require("./with-clinic-rls-scope");
const { withHospitalRlsScope } = require("./with-hospital-rls-scope");
const { reserveSlot, releaseSlot } = require("./create-sql-reservation-slot-repository");

function dateOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  return String(value).slice(0, 10);
}

function timeOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return `${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}`;
  }
  return String(value).slice(0, 5);
}

function idempotencyConflict() {
  const error = new Error("Idempotency key was already used for a different reservation");
  error.status = 409;
  error.code = "IDEMPOTENCY_KEY_REUSED";
  return error;
}

function matchesReservation(existing, requested) {
  return existing.patient_name === requested.patientName
    && dateOnly(existing.birth_date) === requested.birthDate
    && (existing.phone_number ?? null) === (requested.phoneNumber ?? null)
    && existing.referral_category === requested.referralCategory
    && dateOnly(existing.visit_date) === requested.visitDate
    && timeOnly(existing.visit_time) === requested.visitTime;
}

async function insertReservationEvent(client, {
  reservationId,
  clinicId,
  eventType,
  actor = {},
  previousValues = null,
  newValues,
}) {
  return queryOne(client,
    `INSERT INTO reservation_events
      (reservation_id, clinic_id, event_type, changed_by_role, changed_by_account_id, previous_values, new_values)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
     RETURNING id`,
    [reservationId, clinicId, eventType, actor.role ?? "clinic", actor.accountId ?? null,
      previousValues === null ? null : JSON.stringify(previousValues), JSON.stringify(newValues)],
  );
}

function createSqlReservationRepository(db) {
  return {
    async create(reservation, clinicId, actor = {}, idempotencyKey = null) {
      return withClinicRlsScope(db, clinicId, async (client) => {
        if (idempotencyKey !== null) {
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2::text, 0))",
            [clinicId, idempotencyKey],
          );
          const existing = await queryOne(client, RESERVATION_BY_IDEMPOTENCY_KEY_QUERY, [clinicId, idempotencyKey]);
          if (existing) {
            if (!matchesReservation(existing, reservation)) throw idempotencyConflict();
            return existing;
          }
        }
        await reserveSlot(client, reservation);
        const parameters = [
          clinicId,
          reservation.patientName,
          reservation.birthDate,
          reservation.phoneNumber,
          reservation.referralCategory,
          reservation.visitDate,
          reservation.visitTime,
          idempotencyKey,
        ];
        const created = await queryOne(client, CREATE_RESERVATION_QUERY, parameters);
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
        const result = await client.query(RESERVATIONS_FOR_HOSPITAL_QUERY, [
          pagination.visitDate ?? null,
          pagination.referralCategory ?? null,
          pagination.status ?? null,
          limit,
          offset,
        ]);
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
        await releaseSlot(client, previous);
        const cancellationEvent = await insertReservationEvent(client, {
          reservationId,
          clinicId: previous.clinic_id,
          eventType: "cancelled",
          actor,
          previousValues: { status: previous.status },
          newValues: { status: updated.status },
        });
        await client.query(
          `INSERT INTO clinic_notifications
            (clinic_id, reservation_id, reservation_event_id, notification_type)
           VALUES ($1, $2, $3, $4)`,
          [previous.clinic_id, reservationId, cancellationEvent.id, "reservation_cancelled"],
        );
        return updated;
      });
    },
    async findForHospital(reservationId) {
      return withHospitalRlsScope(db, (client) =>
        queryOne(client, RESERVATION_BY_ID_QUERY, [reservationId]),
      );
    },
    async rescheduleForHospital(reservationId, changes, actor = {}) {
      return withHospitalRlsScope(db, async (client) => {
        const previous = await queryOne(
          client,
          `${RESERVATION_BY_ID_QUERY} FOR UPDATE`,
          [reservationId],
        );
        if (!previous || previous.status !== "confirmed") return null;

        if (
          dateOnly(previous.visit_date) === changes.visitDate &&
          timeOnly(previous.visit_time) === changes.visitTime
        ) {
          return previous;
        }

        await reserveSlot(client, {
          visitDate: changes.visitDate,
          visitTime: changes.visitTime,
          referralCategory: previous.referral_category,
        });
        await releaseSlot(client, previous);
        await client.query("SELECT set_config('app.clinic_id', $1, true)", [previous.clinic_id]);
        const updated = await queryOne(client, RESCHEDULE_RESERVATION_QUERY, [
          changes.visitDate,
          changes.visitTime,
          reservationId,
          previous.clinic_id,
        ]);
        const rescheduleEvent = await insertReservationEvent(client, {
          reservationId,
          clinicId: previous.clinic_id,
          eventType: "rescheduled",
          actor,
          previousValues: {
            visitDate: dateOnly(previous.visit_date),
            visitTime: timeOnly(previous.visit_time),
          },
          newValues: { visitDate: changes.visitDate, visitTime: changes.visitTime },
        });
        await client.query(
          `INSERT INTO clinic_notifications
            (clinic_id, reservation_id, reservation_event_id, notification_type, details)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [previous.clinic_id, reservationId, rescheduleEvent.id, "reservation_rescheduled",
            JSON.stringify({ visitDate: changes.visitDate, visitTime: changes.visitTime })],
        );
        return updated;
      });
    },
    async rescheduleForClinic(reservationId, changes, clinicId, actor = {}) {
      return withClinicRlsScope(db, clinicId, async (client) => {
        const previous = await queryOne(
          client,
          `${RESERVATION_BY_ID_AND_CLINIC_QUERY} FOR UPDATE`,
          [reservationId, clinicId],
        );
        if (!previous || previous.status !== "confirmed") return null;

        if (
          dateOnly(previous.visit_date) === changes.visitDate &&
          timeOnly(previous.visit_time) === changes.visitTime
        ) {
          return previous;
        }

        await reserveSlot(client, {
          visitDate: changes.visitDate,
          visitTime: changes.visitTime,
          referralCategory: previous.referral_category,
        });
        await releaseSlot(client, previous);
        const updated = await queryOne(client, RESCHEDULE_RESERVATION_QUERY, [
          changes.visitDate,
          changes.visitTime,
          reservationId,
          clinicId,
        ]);
        const rescheduleEvent = await insertReservationEvent(client, {
          reservationId,
          clinicId,
          eventType: "rescheduled",
          actor,
          previousValues: {
            visitDate: dateOnly(previous.visit_date),
            visitTime: timeOnly(previous.visit_time),
          },
          newValues: { visitDate: changes.visitDate, visitTime: changes.visitTime },
        });
        await client.query(
          `INSERT INTO print_jobs (clinic_id, reservation_id, reservation_event_id)
           VALUES ($1, $2, $3)`,
          [clinicId, reservationId, rescheduleEvent.id],
        );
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
        if (previous.status === "confirmed" && changes.status === "cancelled") {
          await releaseSlot(client, previous);
        } else if (previous.status === "cancelled" && changes.status === "confirmed") {
          await reserveSlot(client, previous);
        }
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
