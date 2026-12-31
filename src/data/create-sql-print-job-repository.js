const { withHospitalRlsScope } = require("./with-hospital-rls-scope");

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 50;
const DEFAULT_LEASE_MILLISECONDS = 5 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 5;

const EXPIRE_EXHAUSTED_PRINT_JOBS_QUERY = `
  WITH exhausted AS (
    UPDATE print_jobs
    SET status = 'failed', lease_expires_at = NULL, updated_at = now()
    WHERE attempt_count >= $1
      AND (
        status = 'pending'
        OR (status = 'processing' AND lease_expires_at <= now())
      )
    RETURNING id, clinic_id, attempt_count
  )
  INSERT INTO audit_logs (event_type, clinic_id, created_at, details)
  SELECT 'hospital_print_job_failed', clinic_id, now(),
         jsonb_build_object('printJobId', id, 'attemptCount', attempt_count,
                            'retryable', false, 'errorCode', 'MAX_ATTEMPTS_EXCEEDED')
  FROM exhausted
`;

const CLAIM_PRINT_JOBS_QUERY = `
  WITH candidate_jobs AS (
    SELECT id
    FROM print_jobs
    WHERE attempt_count < $3
      AND (
        status = 'pending'
        OR (status = 'processing' AND lease_expires_at <= now())
      )
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT $1
  )
  UPDATE print_jobs
  SET status = 'processing',
      attempt_count = print_jobs.attempt_count + 1,
      lease_expires_at = now() + ($2::bigint * interval '1 millisecond'),
      updated_at = now()
  FROM candidate_jobs
  WHERE print_jobs.id = candidate_jobs.id
  RETURNING print_jobs.id, print_jobs.clinic_id, print_jobs.reservation_id,
            print_jobs.reservation_event_id, print_jobs.status,
            print_jobs.attempt_count, print_jobs.lease_expires_at
`;

const MARK_PRINT_JOB_SENT_QUERY = `
  UPDATE print_jobs
  SET status = 'sent', lease_expires_at = NULL, updated_at = now()
  WHERE id = $1 AND status = 'processing'
  RETURNING id, clinic_id, status, attempt_count
`;

const MARK_PRINT_JOB_FAILED_QUERY = `
  UPDATE print_jobs
  SET status = CASE
        WHEN $2::boolean AND attempt_count < $3::integer THEN 'pending'
        ELSE 'failed'
      END,
      lease_expires_at = NULL,
      updated_at = now()
  WHERE id = $1 AND status = 'processing'
  RETURNING id, clinic_id, status, attempt_count
`;

const INSERT_PRINT_JOB_AUDIT_QUERY = `
  INSERT INTO audit_logs (event_type, account_id, clinic_id, created_at, details)
  VALUES ($1, $2, $3, now(), $4::jsonb)
`;

const PRINT_JOB_PAYLOAD_QUERY = `
  SELECT print_jobs.id AS job_id, print_jobs.status, print_jobs.attempt_count,
         reservation_events.id AS event_id, reservation_events.event_type, reservation_events.changed_at,
         reservation_events.previous_values, reservation_events.new_values,
         reservations.reservation_number, reservations.patient_name,
         reservations.birth_date::text AS birth_date, clinics.name AS clinic_name
  FROM print_jobs
  JOIN reservation_events
    ON reservation_events.id = print_jobs.reservation_event_id
   AND reservation_events.clinic_id = print_jobs.clinic_id
   AND reservation_events.reservation_id = print_jobs.reservation_id
  JOIN reservations
    ON reservations.id = print_jobs.reservation_id
   AND reservations.clinic_id = print_jobs.clinic_id
  JOIN clinics ON clinics.id = print_jobs.clinic_id
  WHERE print_jobs.id = $1 AND print_jobs.status = 'processing'
`;

function invalidBatchSize() {
  const error = new RangeError(`Print job batch size must be an integer from 1 to ${MAX_BATCH_SIZE}`);
  error.code = "INVALID_PRINT_JOB_BATCH_SIZE";
  return error;
}

function safeErrorCode(value) {
  return typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value)
    ? value
    : "PRINT_FAILED";
}

function printJobResult(row) {
  return row ? { id: row.id, status: row.status, attempt_count: row.attempt_count } : null;
}

async function writePrintJobAudit(client, eventType, actorAccountId, clinicId, details) {
  await client.query(INSERT_PRINT_JOB_AUDIT_QUERY, [
    eventType,
    actorAccountId ?? null,
    clinicId,
    JSON.stringify(details),
  ]);
}

function createSqlPrintJobRepository(db, {
  leaseMilliseconds = DEFAULT_LEASE_MILLISECONDS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
} = {}) {
  if (!Number.isInteger(leaseMilliseconds) || leaseMilliseconds < 1) {
    throw new RangeError("Print job lease must be a positive integer number of milliseconds");
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError("Maximum print job attempts must be a positive integer");
  }

  return {
    async claimPendingJobs(limit = DEFAULT_BATCH_SIZE, actorAccountId = null) {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) throw invalidBatchSize();

      return withHospitalRlsScope(db, async (client) => {
        await client.query(EXPIRE_EXHAUSTED_PRINT_JOBS_QUERY, [maxAttempts]);
        const result = await client.query(CLAIM_PRINT_JOBS_QUERY, [limit, leaseMilliseconds, maxAttempts]);
        for (const job of result.rows) {
          await writePrintJobAudit(client, "hospital_print_job_claimed", actorAccountId, job.clinic_id, {
            printJobId: job.id,
            attemptCount: job.attempt_count,
          });
        }
        return result.rows;
      });
    },
    async markSent(jobId, actorAccountId = null) {
      return withHospitalRlsScope(db, async (client) => {
        const result = await client.query(MARK_PRINT_JOB_SENT_QUERY, [jobId]);
        const job = result.rows[0];
        if (!job) return null;
        await writePrintJobAudit(client, "hospital_print_job_sent", actorAccountId, job.clinic_id, {
          printJobId: job.id,
          attemptCount: job.attempt_count,
        });
        return printJobResult(job);
      });
    },
    async markFailed(jobId, { retryable = false, actorAccountId = null, errorCode = "PRINT_FAILED" } = {}) {
      return withHospitalRlsScope(db, async (client) => {
        const result = await client.query(MARK_PRINT_JOB_FAILED_QUERY, [jobId, retryable, maxAttempts]);
        const job = result.rows[0];
        if (!job) return null;
        await writePrintJobAudit(client, "hospital_print_job_failed", actorAccountId, job.clinic_id, {
          printJobId: job.id,
          attemptCount: job.attempt_count,
          retryable,
          errorCode: safeErrorCode(errorCode),
        });
        return printJobResult(job);
      });
    },
    async getProcessingJobPayload(jobId) {
      return withHospitalRlsScope(db, async (client) => {
        const result = await client.query(PRINT_JOB_PAYLOAD_QUERY, [jobId]);
        return result.rows[0] ?? null;
      });
    },
  };
}

module.exports = {
  createSqlPrintJobRepository,
  DEFAULT_BATCH_SIZE,
  MAX_BATCH_SIZE,
  DEFAULT_LEASE_MILLISECONDS,
  DEFAULT_MAX_ATTEMPTS,
  EXPIRE_EXHAUSTED_PRINT_JOBS_QUERY,
  CLAIM_PRINT_JOBS_QUERY,
  MARK_PRINT_JOB_SENT_QUERY,
  MARK_PRINT_JOB_FAILED_QUERY,
  PRINT_JOB_PAYLOAD_QUERY,
  INSERT_PRINT_JOB_AUDIT_QUERY,
};
