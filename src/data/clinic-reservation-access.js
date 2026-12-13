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
  actor,
) {
  const reservation = await repository.findById(reservationId, session?.clinicId);
  if (reservation === null || reservation === undefined) return null;

  authorizeClinicDataAccess(session, reservation);
  return repository.update(reservationId, changes, session.clinicId, actor ?? {
    role: session.role,
    accountId: session.accountId,
  });
}

module.exports = { getClinicReservation, updateClinicReservation };
