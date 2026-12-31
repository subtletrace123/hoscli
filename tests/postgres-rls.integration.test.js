const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

const databaseUrl = process.env.TEST_DATABASE_RLS_URL;

async function assertRejectedWithoutAbortingTransaction(client, query, expectedError) {
  await client.query("SAVEPOINT expected_rejection");
  await assert.rejects(query(), expectedError);
  await client.query("ROLLBACK TO SAVEPOINT expected_rejection");
  await client.query("RELEASE SAVEPOINT expected_rejection");
}

test("PostgreSQL RLS hides other clinics and rejects cross-clinic writes", {
  skip: !databaseUrl,
}, async () => {
  const pool = createPostgresPool({
    connectionString: databaseUrl,
    sslMode: process.env.PGSSLMODE ?? "require",
  });
  const client = await pool.connect();

  try {
    await runPostgresMigrations(pool, path.join(__dirname, "..", "migrations"));
    const clinicA = randomUUID();
    const clinicB = randomUUID();
    const reservationA = randomUUID();
    const reservationB = randomUUID();
    const closureDate = "2098-01-01";

    await client.query("BEGIN");
    await client.query("INSERT INTO clinics (id, name) VALUES ($1, 'RLS test A'), ($2, 'RLS test B')", [clinicA, clinicB]);
    await client.query(
      "INSERT INTO calendar_exceptions (calendar_date, exception_type, reason) VALUES ($1, 'hospital_closed', 'RLS test')",
      [closureDate],
    );
    await client.query("SET LOCAL ROLE hoscli_app");
    await assertRejectedWithoutAbortingTransaction(
      client,
      () => client.query("SELECT event_type, account_id, details FROM audit_logs"),
      { code: "42501" },
    );
    const visibleCalendar = await client.query("SELECT calendar_date::text AS calendar_date FROM calendar_exceptions");
    assert.deepEqual(
      visibleCalendar.rows.map(({ calendar_date }) => calendar_date),
      [closureDate],
    );
    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        "INSERT INTO calendar_exceptions (calendar_date, exception_type, reason) VALUES ('2098-01-02', 'hospital_closed', 'forbidden')",
      ),
      { code: "42501" },
    );
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA]);
    await client.query(
      `INSERT INTO reservations (id, clinic_id, reservation_number, patient_name, birth_date, referral_category, visit_date, visit_time)
       VALUES ($1, $2, 'RLS-A', 'Synthetic Patient A', '1980-01-01', 'test', '2027-01-01', '09:00')`,
      [reservationA, clinicA],
    );
    const clinicEvent = await client.query(
      `INSERT INTO reservation_events (reservation_id, clinic_id, event_type, changed_by_role, previous_values, new_values)
       VALUES ($1, $2, 'created', 'clinic', NULL, '{"status":"confirmed"}') RETURNING id`,
      [reservationA, clinicA],
    );
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicB]);
    await client.query(
      `INSERT INTO reservations (id, clinic_id, reservation_number, patient_name, birth_date, referral_category, visit_date, visit_time)
       VALUES ($1, $2, 'RLS-B', 'Synthetic Patient B', '1980-01-01', 'test', '2027-01-01', '09:00')`,
      [reservationB, clinicB],
    );
    await client.query("RESET app.clinic_id");

    const withoutContext = await client.query("SELECT id FROM reservations");
    assert.deepEqual(withoutContext.rows, []);
    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO reservation_events (reservation_id, clinic_id, event_type, changed_by_role)
         VALUES ($1, $2, 'updated', 'clinic')`,
        [reservationA, clinicA],
      ),
      { code: "42501" },
    );

    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA]);
    const visible = await client.query("SELECT id FROM reservations");
    assert.deepEqual(visible.rows.map(({ id }) => id), [reservationA]);
    const clinicReschedule = await client.query(
      "UPDATE reservations SET visit_date = '2027-01-07', visit_time = '10:30' WHERE id = $1 RETURNING id",
      [reservationA],
    );
    assert.deepEqual(clinicReschedule.rows.map(({ id }) => id), [reservationA]);
    const clinicRescheduleEvent = await client.query(
      `INSERT INTO reservation_events
        (reservation_id, clinic_id, event_type, changed_by_role, previous_values, new_values)
       VALUES ($1, $2, 'rescheduled', 'clinic',
         '{"visitDate":"2027-01-01","visitTime":"09:00"}',
         '{"visitDate":"2027-01-07","visitTime":"10:30"}') RETURNING id`,
      [reservationA, clinicA],
    );
    const printJobId = randomUUID();
    await client.query(
      `INSERT INTO print_jobs (id, clinic_id, reservation_id, reservation_event_id)
       VALUES ($1, $2, $3, $4)`,
      [printJobId, clinicA, reservationA, clinicRescheduleEvent.rows[0].id],
    );
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicB]);
    const clinicPrintJobUpdate = await client.query(
      "UPDATE print_jobs SET status = 'failed' WHERE id = $1 RETURNING id",
      [printJobId],
    );
    assert.deepEqual(clinicPrintJobUpdate.rows, []);
    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO print_jobs (clinic_id, reservation_id, reservation_event_id)
         VALUES ($1, $2, $3)`,
        [clinicA, reservationA, clinicEvent.rows[0].id],
      ),
      { code: "42501" },
    );
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA]);
    const hiddenPrintJob = await client.query("SELECT id FROM print_jobs WHERE id = $1", [printJobId]);
    assert.deepEqual(hiddenPrintJob.rows, []);

    await client.query("SELECT set_config('app.actor_role', $1, true)", ["hospital_staff"]);
    await client.query("RESET app.clinic_id");
    const hiddenPendingEvent = await client.query(
      "SELECT id FROM reservation_events WHERE id = $1",
      [clinicRescheduleEvent.rows[0].id],
    );
    assert.deepEqual(hiddenPendingEvent.rows, []);
    const hospitalVisible = await client.query(
      "SELECT id FROM reservations WHERE clinic_id IN ($1, $2) ORDER BY id",
      [clinicA, clinicB],
    );
    assert.deepEqual(hospitalVisible.rows.map(({ id }) => id).sort(), [reservationA, reservationB].sort());
    const visibleClinicName = await client.query(
      `SELECT clinics.name AS clinic_name FROM reservations
       JOIN clinics ON clinics.id = reservations.clinic_id WHERE reservations.id = $1`,
      [reservationA],
    );
    assert.deepEqual(visibleClinicName.rows, [{ clinic_name: "RLS test A" }]);
    const hospitalPrintJob = await client.query("SELECT id, status FROM print_jobs WHERE reservation_id = $1", [reservationA]);
    assert.equal(hospitalPrintJob.rows.length, 1);
    assert.equal(hospitalPrintJob.rows[0].status, "pending");
    const hospitalClaim = await client.query(
      `UPDATE print_jobs
       SET status = 'processing', attempt_count = attempt_count + 1,
           lease_expires_at = now() + interval '1 minute'
       WHERE id = $1 RETURNING id, status, attempt_count`,
      [hospitalPrintJob.rows[0].id],
    );
    assert.deepEqual(hospitalClaim.rows.map(({ status, attempt_count }) => ({ status, attempt_count })), [
      { status: "processing", attempt_count: 1 },
    ]);
    const hospitalPayload = await client.query(
      "SELECT previous_values, new_values FROM reservation_events WHERE id = $1",
      [clinicRescheduleEvent.rows[0].id],
    );
    assert.deepEqual(hospitalPayload.rows, [{
      previous_values: { visitDate: "2027-01-01", visitTime: "09:00" },
      new_values: { visitDate: "2027-01-07", visitTime: "10:30" },
    }]);
    const hospitalCompletion = await client.query(
      "UPDATE print_jobs SET status = 'sent', lease_expires_at = NULL WHERE id = $1 RETURNING status",
      [hospitalPrintJob.rows[0].id],
    );
    assert.deepEqual(hospitalCompletion.rows, [{ status: "sent" }]);
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA]);
    const hospitalRescheduleEvent = await client.query(
      `INSERT INTO reservation_events (reservation_id, clinic_id, event_type, changed_by_role, new_values)
       VALUES ($1, $2, 'rescheduled', 'hospital_staff', '{"visitDate":"2027-01-08","visitTime":"11:30"}') RETURNING id`,
      [reservationA, clinicA],
    );
    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO print_jobs (clinic_id, reservation_id, reservation_event_id)
         VALUES ($1, $2, $3)`,
        [clinicA, reservationA, hospitalRescheduleEvent.rows[0].id],
      ),
      { code: "42501" },
    );
    const hospitalReschedule = await client.query(
      "UPDATE reservations SET visit_date = '2027-01-06', visit_time = '11:30' WHERE id = $1 AND status = 'confirmed' RETURNING id",
      [reservationB],
    );
    assert.deepEqual(hospitalReschedule.rows.map(({ id }) => id), [reservationB]);
    const hospitalWrite = await client.query(
      "UPDATE reservations SET status = 'cancelled' WHERE id = $1 RETURNING id",
      [reservationB],
    );
    assert.deepEqual(hospitalWrite.rows.map(({ id }) => id), [reservationB]);
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicB]);
    const cancellationEvent = await client.query(
      `INSERT INTO reservation_events (reservation_id, clinic_id, event_type, changed_by_role, new_values)
       VALUES ($1, $2, 'cancelled', 'hospital_staff', '{"status":"cancelled"}') RETURNING id`,
      [reservationB, clinicB],
    );
    const notificationId = randomUUID();
    await client.query(
      `INSERT INTO clinic_notifications (id, clinic_id, reservation_id, reservation_event_id, notification_type)
       VALUES ($1, $2, $3, $4, 'reservation_cancelled')`,
      [notificationId, clinicB, reservationB, cancellationEvent.rows[0].id],
    );
    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO clinic_notifications (clinic_id, reservation_id, reservation_event_id, notification_type)
         VALUES ($1, $2, $3, 'reservation_cancelled')`,
        [clinicB, reservationB, clinicEvent.rows[0].id],
      ),
      { code: "23503" },
    );
    await client.query("RESET app.actor_role");
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA]);

    const crossClinicNotificationRead = await client.query(
      "SELECT id FROM clinic_notifications WHERE id = $1",
      [notificationId],
    );
    assert.deepEqual(crossClinicNotificationRead.rows, []);
    const crossClinicNotificationUpdate = await client.query(
      "UPDATE clinic_notifications SET acknowledged_at = now() WHERE id = $1 RETURNING id",
      [notificationId],
    );
    assert.deepEqual(crossClinicNotificationUpdate.rows, []);
    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO clinic_notifications (clinic_id, reservation_id, reservation_event_id, notification_type)
         VALUES ($1, $2, $3, 'reservation_cancelled')`,
        [clinicB, reservationB, cancellationEvent.rows[0].id],
      ),
      { code: "42501" },
    );
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicB]);
    const ownClinicNotification = await client.query(
      "SELECT id FROM clinic_notifications WHERE id = $1",
      [notificationId],
    );
    assert.deepEqual(ownClinicNotification.rows.map(({ id }) => id), [notificationId]);
    const acknowledgedNotification = await client.query(
      "UPDATE clinic_notifications SET acknowledged_at = now() WHERE id = $1 RETURNING id, acknowledged_at",
      [notificationId],
    );
    assert.equal(acknowledgedNotification.rows[0].id, notificationId);
    assert.ok(acknowledgedNotification.rows[0].acknowledged_at);
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA]);

    const crossClinicUpdate = await client.query(
      "UPDATE reservations SET status = 'cancelled' WHERE id = $1 RETURNING id",
      [reservationB],
    );
    assert.deepEqual(crossClinicUpdate.rows, []);

    const crossClinicRead = await client.query(
      "SELECT id FROM reservations WHERE id = $1",
      [reservationB],
    );
    assert.deepEqual(crossClinicRead.rows, []);

    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO reservations (clinic_id, reservation_number, patient_name, birth_date, referral_category, visit_date, visit_time)
         VALUES ($1, 'RLS-CROSS', 'Synthetic Patient C', '1980-01-01', 'test', '2027-01-01', '09:00')`,
        [clinicB],
      ),
      { code: "42501" },
    );

    await assertRejectedWithoutAbortingTransaction(client,
      () => client.query(
        `INSERT INTO reservation_events (reservation_id, clinic_id, event_type, changed_by_role)
         VALUES ($1, $2, 'created', 'clinic')`,
        [reservationB, clinicB],
      ),
      { code: "42501" },
    );
  } finally {
    try { await client.query("ROLLBACK"); } finally {
      client.release();
      await pool.end();
    }
  }
});
