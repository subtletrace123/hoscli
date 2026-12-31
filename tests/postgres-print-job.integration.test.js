const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { createSqlPrintJobRepository } = require("../src/data/create-sql-print-job-repository");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

test("PostgreSQL print jobs are claimed once, reclaimed after lease expiry, and retried to a limit", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const pool = createPostgresPool();
  const clinicId = randomUUID();
  const hospitalAccountId = randomUUID();
  const hospitalLoginId = `print-audit-${hospitalAccountId}`;
  const reservationId = randomUUID();
  const eventIds = [];
  const jobIds = [];

  try {
    await runPostgresMigrations(pool, path.join(__dirname, "..", "migrations"));
    await pool.query("INSERT INTO clinics (id, name) VALUES ($1, 'Synthetic Print Job Clinic')", [clinicId]);
    await pool.query(
      "INSERT INTO accounts (id, login_id, role, password_hash) VALUES ($1, $2, 'hospital_staff', 'test-hash')",
      [hospitalAccountId, hospitalLoginId],
    );
    await pool.query(
      `INSERT INTO reservations
        (id, clinic_id, reservation_number, patient_name, birth_date, referral_category, visit_date, visit_time)
       VALUES ($1, $2, 'PRINT-TEST', 'Synthetic Patient', '1985-03-14', '胃', '2027-03-01', '09:30')`,
      [reservationId, clinicId],
    );
    for (let index = 0; index < 2; index += 1) {
      const event = await pool.query(
        `INSERT INTO reservation_events
          (reservation_id, clinic_id, event_type, changed_by_role, new_values)
         VALUES ($1, $2, 'rescheduled', 'clinic', $3::jsonb) RETURNING id`,
        [reservationId, clinicId, JSON.stringify({ visitDate: `2027-03-0${index + 2}`, visitTime: "10:00" })],
      );
      eventIds.push(event.rows[0].id);
      const job = await pool.query(
        "INSERT INTO print_jobs (clinic_id, reservation_id, reservation_event_id) VALUES ($1, $2, $3) RETURNING id",
        [clinicId, reservationId, event.rows[0].id],
      );
      jobIds.push(job.rows[0].id);
    }

    const repository = createSqlPrintJobRepository(pool);
    const concurrentClaims = await Promise.all([
      repository.claimPendingJobs(1, hospitalAccountId),
      repository.claimPendingJobs(1, hospitalAccountId),
    ]);
    const claimedIds = concurrentClaims.flat().map(({ id }) => id);
    assert.equal(claimedIds.length, 2);
    assert.equal(new Set(claimedIds).size, 2);
    assert.ok(concurrentClaims.flat().every(({ status, attempt_count }) => status === "processing" && attempt_count === 1));

    const abandonedJobId = jobIds[0];
    const payload = await repository.getProcessingJobPayload(abandonedJobId);
    assert.deepEqual({
      job_id: payload.job_id,
      status: payload.status,
      attempt_count: payload.attempt_count,
      event_id: payload.event_id,
      reservation_number: payload.reservation_number,
      clinic_name: payload.clinic_name,
      patient_name: payload.patient_name,
      birth_date: payload.birth_date,
      previous_values: payload.previous_values,
      new_values: payload.new_values,
    }, {
      job_id: abandonedJobId,
      status: "processing",
      attempt_count: 1,
      event_id: eventIds[0],
      reservation_number: "PRINT-TEST",
      clinic_name: "Synthetic Print Job Clinic",
      patient_name: "Synthetic Patient",
      birth_date: "1985-03-14",
      previous_values: null,
      new_values: { visitDate: "2027-03-02", visitTime: "10:00" },
    });
    assert.ok(payload.changed_at instanceof Date);
    await pool.query(
      "UPDATE print_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1",
      [abandonedJobId],
    );
    const reclaimed = await repository.claimPendingJobs(1, hospitalAccountId);
    assert.deepEqual(reclaimed.map(({ id, attempt_count }) => ({ id, attempt_count })), [{ id: abandonedJobId, attempt_count: 2 }]);

    assert.deepEqual(await repository.markFailed(abandonedJobId, { retryable: true, actorAccountId: hospitalAccountId }), {
      id: abandonedJobId, status: "pending", attempt_count: 2,
    });
    for (let attempt = 3; attempt <= 5; attempt += 1) {
      const [claimed] = await repository.claimPendingJobs(1, hospitalAccountId);
      assert.equal(claimed.id, abandonedJobId);
      assert.equal(claimed.attempt_count, attempt);
      const result = await repository.markFailed(abandonedJobId, { retryable: true, actorAccountId: hospitalAccountId });
      assert.equal(result.status, attempt === 5 ? "failed" : "pending");
    }

    const otherJob = jobIds[1];
    assert.deepEqual(await repository.markSent(otherJob, hospitalAccountId), { id: otherJob, status: "sent", attempt_count: 1 });
    assert.equal(await repository.markSent(otherJob), null);

    const printAudit = await pool.query(
      `SELECT event_type, account_id, clinic_id, created_at, details
       FROM audit_logs WHERE details ->> 'printJobId' = $1 ORDER BY id`,
      [otherJob],
    );
    assert.deepEqual(printAudit.rows.map(({ event_type, account_id, clinic_id, details }) => ({
      event_type, account_id, clinic_id, details,
    })), [
      {
        event_type: "hospital_print_job_claimed",
        account_id: hospitalAccountId,
        clinic_id: clinicId,
        details: { printJobId: otherJob, attemptCount: 1 },
      },
      {
        event_type: "hospital_print_job_sent",
        account_id: hospitalAccountId,
        clinic_id: clinicId,
        details: { printJobId: otherJob, attemptCount: 1 },
      },
    ]);
    assert.ok(printAudit.rows.every(({ created_at }) => created_at instanceof Date));

    const failureAudit = await pool.query(
      "SELECT details FROM audit_logs WHERE event_type = 'hospital_print_job_failed' AND details ->> 'printJobId' = $1",
      [abandonedJobId],
    );
    assert.equal(failureAudit.rows.length, 4);
    assert.ok(failureAudit.rows.every(({ details }) => details.errorCode === "PRINT_FAILED" && details.retryable));
  } finally {
    await pool.query(
      "DELETE FROM audit_logs WHERE details ->> 'printJobId' = ANY($1::text[])",
      [jobIds],
    );
    await pool.query("DELETE FROM print_jobs WHERE clinic_id = $1", [clinicId]);
    await pool.query("DELETE FROM reservation_events WHERE clinic_id = $1", [clinicId]);
    await pool.query("DELETE FROM reservations WHERE clinic_id = $1", [clinicId]);
    await pool.query("DELETE FROM clinics WHERE id = $1", [clinicId]);
    await pool.query("DELETE FROM accounts WHERE id = $1", [hospitalAccountId]);
    await pool.end();
  }
});
