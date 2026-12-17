const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { parsePagination } = require("./create-clinic-reservations-handler");

function createHospitalReservationsHandler({ repository }) {
  return async function hospitalReservationsHandler(request) {
    authorizeApiRequest(request?.session, "hospital");
    const pagination = parsePagination(request?.query);
    const reservations = await repository.listForHospital(pagination);
    return { status: 200, body: { reservations } };
  };
}

module.exports = { createHospitalReservationsHandler };
