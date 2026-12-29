const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { createSqlReservationRepository } = require("../src/data/create-sql-reservation-repository");
const { createSqlClinicNotificationRepository } = require("../src/data/create-sql-clinic-notification-repository");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

test("PostgreSQL migrations and reservation repository work with real clinic isolation", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const pool = createPostgresPool();
  const clinicIds = [randomUUID(), randomUUID()];
  const hospitalStaffId = randomUUID();
  const slotDate = "2027-02-10";
  const slotTime = "09:30";
  const rescheduleDate = "2027-02-11";
  const rescheduleTime = "10:00";
  const clinicRescheduleDate = "2027-02-12";
  const category = "胃";

  try {
    const migrationDirectory = path.join(__dirname, "..", "migrations");
    await runPostgresMigrations(pool, migrationDirectory);
    assert.deepEqual(await runPostgresMigrations(pool, migrationDirectory), []);

    await pool.query(
      "INSERT INTO clinics (id, name) VALUES ($1, $2), ($3, $4)",
      [clinicIds[0], "Synthetic Clinic A", clinicIds[1], "Synthetic Clinic B"],
    );
    await pool.query(
      "INSERT INTO accounts (id, login_id, role, password_hash) VALUES ($1, $2, 'hospital_staff', 'test-hash')",
      [hospitalStaffId, `slot-test-${hospitalStaffId}`],
    );
    await pool.query(
      `INSERT INTO reservation_slots (visit_date, visit_time, referral_category, capacity, configured_by_account_id)
       VALUES ($1, $2, $3, 5, $4)`,
      [slotDate, slotTime, category, hospitalStaffId],
    );
    await pool.query(
      `INSERT INTO reservation_slots (visit_date, visit_time, referral_category, capacity, configured_by_account_id)
       VALUES ($1, $2, $3, 1, $4)`,
      [rescheduleDate, rescheduleTime, category, hospitalStaffId],
    );
    await pool.query(
      `INSERT INTO reservation_slots (visit_date, visit_time, referral_category, capacity, configured_by_account_id)
       VALUES ($1, $2, $3, 1, $4)`,
      [clinicRescheduleDate, rescheduleTime, category, hospitalStaffId],
    );

    const repository = createSqlReservationRepository(pool);
    const reservationInput = {
      patientName: "Synthetic Patient",
      birthDate: "1985-03-14",
      phoneNumber: null,
      referralCategory: category,
      visitDate: slotDate,
      visitTime: slotTime,
    };
    const idempotencyKey = randomUUID();
    const retried = await Promise.all(
      Array.from({ length: 3 }, () => repository.create(
        reservationInput, clinicIds[0], { role: "clinic" }, idempotencyKey,
      )),
    );
    assert.equal(new Set(retried.map(({ id }) => id)).size, 1);
    const reusedKeyConflict = { ...reservationInput, patientName: "Different Synthetic Patient" };
    await assert.rejects(
      repository.create(reusedKeyConflict, clinicIds[0], { role: "clinic" }, idempotencyKey),
      (error) => error.code === "IDEMPOTENCY_KEY_REUSED" && error.status === 409,
    );
    const keyedEventCount = await pool.query(
      "SELECT COUNT(*)::int AS count FROM reservation_events WHERE reservation_id = $1 AND event_type = 'created'",
      [retried[0].id],
    );
    assert.equal(keyedEventCount.rows[0].count, 1);

    const created = [retried[0], ...await Promise.all(
      Array.from({ length: 4 }, () => repository.create(reservationInput, clinicIds[0])),
    )];

    assert.deepEqual(
      created.map((reservation) => reservation.reservation_number).sort(),
      ["R-000001", "R-000002", "R-000003", "R-000004", "R-000005"],
    );
    assert.equal((await repository.list(clinicIds[0])).length, 5);
    assert.deepEqual(await repository.list(clinicIds[1]), []);
    assert.equal(await repository.findById(created[0].id, clinicIds[1]), null);
    await assert.rejects(
      repository.create(reservationInput, clinicIds[1]),
      (error) => error.code === "RESERVATION_SLOT_UNAVAILABLE" && error.status === 409,
    );
    const rescheduled = await repository.rescheduleForHospital(
      created[0].id,
      { visitDate: rescheduleDate, visitTime: rescheduleTime },
      { role: "hospital_staff", accountId: hospitalStaffId },
    );
    assert.equal(rescheduled.visit_date, rescheduleDate);
    assert.equal(String(rescheduled.visit_time).slice(0, 5), rescheduleTime);
    const rescheduleEvent = await pool.query(
      "SELECT previous_values, new_values, changed_by_role FROM reservation_events WHERE reservation_id = $1 AND event_type = 'rescheduled'",
      [created[0].id],
    );
    assert.deepEqual(rescheduleEvent.rows[0], {
      previous_values: { visitDate: slotDate, visitTime: slotTime },
      new_values: { visitDate: rescheduleDate, visitTime: rescheduleTime },
      changed_by_role: "hospital_staff",
    });
    const hospitalPrintJobs = await pool.query(
      "SELECT COUNT(*)::int AS count FROM print_jobs WHERE reservation_id = $1",
      [created[0].id],
    );
    assert.equal(hospitalPrintJobs.rows[0].count, 0);
    await assert.rejects(
      repository.rescheduleForClinic(
        created[1].id,
        { visitDate: rescheduleDate, visitTime: rescheduleTime },
        clinicIds[0],
      ),
      (error) => error.code === "RESERVATION_SLOT_UNAVAILABLE" && error.status === 409,
    );
    const afterFullSlotAttempt = await pool.query(
      "SELECT visit_date::text AS visit_date FROM reservations WHERE id = $1",
      [created[1].id],
    );
    assert.equal(afterFullSlotAttempt.rows[0].visit_date, slotDate);
    const clinicRescheduled = await repository.rescheduleForClinic(
      created[1].id,
      { visitDate: clinicRescheduleDate, visitTime: rescheduleTime },
      clinicIds[0],
      { role: "clinic" },
    );
    assert.equal(clinicRescheduled.visit_date, clinicRescheduleDate);
    const queuedPrintJob = await pool.query(
      `SELECT print_jobs.status, print_jobs.attempt_count, reservation_events.new_values
       FROM print_jobs
       JOIN reservation_events ON reservation_events.id = print_jobs.reservation_event_id
       WHERE print_jobs.reservation_id = $1`,
      [created[1].id],
    );
    assert.deepEqual(queuedPrintJob.rows, [{
      status: "pending", attempt_count: 0,
      new_values: { visitDate: clinicRescheduleDate, visitTime: rescheduleTime },
    }]);
    const slot = await pool.query(
      "SELECT reserved_count FROM reservation_slots WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3",
      [slotDate, slotTime, category],
    );
    assert.equal(slot.rows[0].reserved_count, 3);
    await repository.cancelForHospital(created[0].id, { role: "hospital_staff", accountId: hospitalStaffId });
    await repository.cancelForHospital(created[0].id, { role: "hospital_staff", accountId: hospitalStaffId });
    const notificationRepository = createSqlClinicNotificationRepository(pool);
    const clinicNotifications = await notificationRepository.listForClinic(clinicIds[0]);
    const otherClinicNotifications = await notificationRepository.listForClinic(clinicIds[1]);
    assert.equal(clinicNotifications.length, 2);
    assert.equal(clinicNotifications[0].reservation_id, created[0].id);
    assert.equal(clinicNotifications[0].notification_type, "reservation_cancelled");
    const rescheduleNotification = clinicNotifications.find(({ notification_type }) => notification_type === "reservation_rescheduled");
    assert.deepEqual(rescheduleNotification.details, { visitDate: rescheduleDate, visitTime: rescheduleTime });
    assert.deepEqual(otherClinicNotifications, []);
    assert.equal(await notificationRepository.acknowledgeForClinic(clinicNotifications[0].id, clinicIds[1]), null);
    const acknowledged = await notificationRepository.acknowledgeForClinic(clinicNotifications[0].id, clinicIds[0]);
    assert.ok(acknowledged.acknowledged_at);
    const notificationCount = await pool.query(
      "SELECT COUNT(*)::int AS count FROM clinic_notifications WHERE reservation_id = $1",
      [created[0].id],
    );
    assert.equal(notificationCount.rows[0].count, 2);
    const afterCancellation = await pool.query(
      "SELECT reserved_count FROM reservation_slots WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3",
      [slotDate, slotTime, category],
    );
    assert.equal(afterCancellation.rows[0].reserved_count, 3);
    await repository.create(reservationInput, clinicIds[1]);
    const confirmedReservations = await repository.listForHospital({
      visitDate: slotDate, referralCategory: category, status: "confirmed", limit: 100, offset: 0,
    });
    const cancelledReservations = await repository.listForHospital({
      referralCategory: category, status: "cancelled", limit: 100, offset: 0,
    });
    assert.equal(confirmedReservations.length, 4);
    assert.deepEqual(new Set(confirmedReservations.map(({ clinic_name }) => clinic_name)), new Set(["Synthetic Clinic A", "Synthetic Clinic B"]));
    assert.equal(cancelledReservations.length, 1);
  } finally {
    await pool.query("DELETE FROM clinic_notifications WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM print_jobs WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM reservation_events WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM reservations WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM clinic_reservation_counters WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM reservation_slots WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3", [slotDate, slotTime, category]);
    await pool.query("DELETE FROM reservation_slots WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3", [rescheduleDate, rescheduleTime, category]);
    await pool.query("DELETE FROM reservation_slots WHERE visit_date = $1 AND visit_time = $2 AND referral_category = $3", [clinicRescheduleDate, rescheduleTime, category]);
    await pool.query("DELETE FROM accounts WHERE id = $1", [hospitalStaffId]);
    await pool.query("DELETE FROM clinics WHERE id = ANY($1::uuid[])", [clinicIds]);
    await pool.end();
  }
});
