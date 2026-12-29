const { withClinicRlsScope } = require("./with-clinic-rls-scope");

const CLINIC_NOTIFICATIONS_QUERY = `
  SELECT clinic_notifications.id, clinic_notifications.clinic_id,
         clinic_notifications.notification_type, clinic_notifications.created_at,
         clinic_notifications.acknowledged_at, clinic_notifications.details,
         reservations.id AS reservation_id, reservations.reservation_number,
         COALESCE(clinic_notifications.details->>'visitDate', reservations.visit_date::text) AS visit_date,
         COALESCE(clinic_notifications.details->>'visitTime', reservations.visit_time::text) AS visit_time
  FROM clinic_notifications
  JOIN reservations
    ON reservations.id = clinic_notifications.reservation_id
   AND reservations.clinic_id = clinic_notifications.clinic_id
  WHERE clinic_notifications.clinic_id = $1
  ORDER BY clinic_notifications.created_at DESC, clinic_notifications.id DESC
  LIMIT $2`;

const ACKNOWLEDGE_CLINIC_NOTIFICATION_QUERY = `
  UPDATE clinic_notifications
  SET acknowledged_at = COALESCE(acknowledged_at, now())
  WHERE id = $1 AND clinic_id = $2
  RETURNING id, clinic_id, reservation_id, notification_type, created_at, acknowledged_at`;

function createSqlClinicNotificationRepository(db) {
  return {
    async listForClinic(clinicId) {
      return withClinicRlsScope(db, clinicId, async (client) => {
        const result = await client.query(CLINIC_NOTIFICATIONS_QUERY, [clinicId, 25]);
        return result.rows;
      });
    },
    async acknowledgeForClinic(notificationId, clinicId) {
      return withClinicRlsScope(db, clinicId, async (client) => {
        const result = await client.query(ACKNOWLEDGE_CLINIC_NOTIFICATION_QUERY, [notificationId, clinicId]);
        return result.rows[0] ?? null;
      });
    },
  };
}

module.exports = {
  createSqlClinicNotificationRepository,
  CLINIC_NOTIFICATIONS_QUERY,
  ACKNOWLEDGE_CLINIC_NOTIFICATION_QUERY,
};
