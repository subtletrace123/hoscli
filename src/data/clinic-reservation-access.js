const { authorizeClinicDataAccess } = require("../auth/authorize-clinic-data-access");

async function getClinicReservation(session, reservationId, repository) {
  const reservation = await repository.findById(reservationId, session?.clinicId);
  if (reservation === null || reservation === undefined) return null;

  authorizeClinicDataAccess(session, reservation);
  return reservation;
}

async function updateClinicReservation(
  session,
  reservationId,
  changes,
  repository,
) {
  const reservation = await repository.findById(reservationId, session?.clinicId);
  if (reservation === null || reservation === undefined) return null;

  authorizeClinicDataAccess(session, reservation);
  return repository.update(reservationId, changes, session.clinicId);
}

module.exports = { getClinicReservation, updateClinicReservation };
