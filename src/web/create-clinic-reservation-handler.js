const { authorizeApiRequest } = require("../auth/authorize-api-request");

function createClinicReservationHandler({ repository }) {
  return async function clinicReservationCreateHandler(request) {
    const session = authorizeApiRequest(request?.session, "clinic");
    const reservation = await repository.create(request.body ?? {}, session.clinicId);

    return { status: 201, body: { reservation } };
  };
}

module.exports = { createClinicReservationHandler };
