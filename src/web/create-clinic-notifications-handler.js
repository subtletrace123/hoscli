const { authorizeApiRequest } = require("../auth/authorize-api-request");

function notificationNotFound() {
  const error = new Error("Notification not found");
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
}

function invalidNotificationStatus() {
  const error = new Error("Invalid notification status");
  error.status = 400;
  error.code = "INVALID_NOTIFICATION_STATUS";
  return error;
}

function methodNotAllowed() {
  const error = new Error("Method not allowed");
  error.status = 405;
  error.code = "METHOD_NOT_ALLOWED";
  return error;
}

function isNotificationId(value) {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function createClinicNotificationsHandler({ repository }) {
  return async function clinicNotificationsHandler(request) {
    const session = authorizeApiRequest(request?.session, "clinic");

    if (request.method === "GET" && request.notificationId === undefined) {
      return {
        status: 200,
        body: { notifications: await repository.listForClinic(session.clinicId) },
      };
    }

    if (request.method !== "PATCH" || request.notificationId === undefined) throw methodNotAllowed();
    if (!isNotificationId(request.notificationId)) throw notificationNotFound();
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)
      || Object.keys(request.body).length !== 1 || request.body.status !== "acknowledged") {
      throw invalidNotificationStatus();
    }

    const notification = await repository.acknowledgeForClinic(request.notificationId, session.clinicId);
    if (notification === null) throw notificationNotFound();
    return { status: 200, body: { notification } };
  };
}

module.exports = { createClinicNotificationsHandler };
