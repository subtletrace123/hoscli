const { belongsToClinic } = require("./belongs-to-clinic");
const { AuthorizationError } = require("../auth/authorization-error");

async function findClinicData(clinicId, repository) {
  const rows = await repository.list(clinicId);
  return rows.filter((row) => belongsToClinic(row, clinicId));
}

async function findClinicDataForSession(session, repository) {
  if (session?.role !== "clinic" || !session.clinicId) {
    throw new AuthorizationError();
  }
  return findClinicData(session.clinicId, repository);
}

async function findClinicDataForRequest(session, request, repository) {
  if (request?.clinicId && request.clinicId !== session?.clinicId) {
    throw new AuthorizationError();
  }
  return findClinicDataForSession(session, repository);
}

module.exports = {
  findClinicData,
  findClinicDataForSession,
  findClinicDataForRequest,
};
