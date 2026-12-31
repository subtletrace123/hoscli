const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlPrintJobRepository } = require("../src/data/create-sql-print-job-repository");

function createClient(responses = []) {
  const calls = [];
  return {
    calls,
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      const response = responses.shift();
      return response ?? { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
}

test("print queue claims available and expired jobs atomically under the hospital role", async () => {
  const claimed = [{ id: "job-1", status: "processing", attempt_count: 1 }];
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [] }, { rows: claimed }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.claimPendingJobs(4), claimed);
  assert.equal(client.calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  assert.deepEqual(client.calls[1].parameters, ["hospital_staff"]);
  const claim = client.calls.find(({ sql }) => /WITH candidate_jobs/i.test(sql));
  assert.ok(claim);
  assert.match(claim.sql, /FOR UPDATE SKIP LOCKED/i);
  assert.match(claim.sql, /status = 'pending'/i);
  assert.match(claim.sql, /lease_expires_at <= now\(\)/i);
  assert.match(claim.sql, /attempt_count = print_jobs\.attempt_count \+ 1/i);
  assert.deepEqual(claim.parameters, [4, 300_000, 5]);
  const expireExhausted = client.calls.find(({ sql }) => /SET status = 'failed'[\s\S]*lease_expires_at <= now\(\)/i.test(sql));
  assert.ok(expireExhausted);
  assert.match(expireExhausted.sql, /INSERT INTO audit_logs/i);
  assert.match(expireExhausted.sql, /MAX_ATTEMPTS_EXCEEDED/i);
  assert.deepEqual(expireExhausted.parameters, [5]);
});

test("print queue marks only a processing job as sent and clears its lease", async () => {
  const sent = { id: "job-1", clinic_id: "clinic-1", status: "sent", attempt_count: 1 };
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [sent] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.markSent("job-1"), { id: "job-1", status: "sent", attempt_count: 1 });
  const update = client.calls.find(({ sql }) => /UPDATE print_jobs/i.test(sql));
  assert.match(update.sql, /status = 'sent'/i);
  assert.match(update.sql, /lease_expires_at = NULL/i);
  assert.match(update.sql, /WHERE id = \$1 AND status = 'processing'/i);
  assert.deepEqual(update.parameters, ["job-1"]);
});

test("print queue retries retryable failures and marks permanent or exhausted failures", async (t) => {
  for (const [name, retryable, attemptCount, expectedStatus] of [
    ["retryable below limit", true, "pending"],
    ["retryable at limit", true, "failed"],
    ["permanent", false, "failed"],
  ]) await t.test(name, async () => {
    const failed = { id: "job-1", clinic_id: "clinic-1", status: expectedStatus, attempt_count: 2 };
    const client = createClient([{ rows: [] }, { rows: [] }, { rows: [failed] }, { rows: [] }, { rows: [] }]);
    const repository = createSqlPrintJobRepository({ async connect() { return client; } });

    assert.deepEqual(await repository.markFailed("job-1", { retryable }), {
      id: "job-1", status: expectedStatus, attempt_count: 2,
    });
    const update = client.calls.find(({ sql }) => /UPDATE print_jobs/i.test(sql));
    assert.match(update.sql, /CASE\s+WHEN \$2::boolean AND attempt_count < \$3::integer THEN 'pending'\s+ELSE 'failed'\s+END/i);
    assert.match(update.sql, /lease_expires_at = NULL/i);
    assert.match(update.sql, /WHERE id = \$1 AND status = 'processing'/i);
    assert.deepEqual(update.parameters, ["job-1", retryable, 5]);
  });
});

test("print queue returns null when a job is not currently processing", async () => {
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.equal(await repository.markSent("job-1"), null);
});

test("print queue records the hospital staff member and time when a job is claimed", async () => {
  const clinicId = "clinic-1";
  const job = { id: "job-1", clinic_id: clinicId, status: "processing", attempt_count: 1 };
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [job] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  await repository.claimPendingJobs(1, "hospital-staff-1");

  const audit = client.calls.find(({ parameters }) => parameters?.[0] === "hospital_print_job_claimed");
  assert.ok(audit);
  assert.deepEqual(audit.parameters.slice(0, 3), ["hospital_print_job_claimed", "hospital-staff-1", clinicId]);
  assert.deepEqual(JSON.parse(audit.parameters[3]), { printJobId: "job-1", attemptCount: 1 });
});

test("print completion records the operator and attempt in the audit log", async () => {
  const clinicId = "clinic-1";
  const sent = { id: "job-1", clinic_id: clinicId, status: "sent", attempt_count: 2 };
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [sent] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.markSent("job-1", "hospital-staff-1"), {
    id: "job-1", status: "sent", attempt_count: 2,
  });
  const audit = client.calls.find(({ parameters }) => parameters?.[0] === "hospital_print_job_sent");
  assert.ok(audit);
  assert.deepEqual(audit.parameters.slice(0, 3), ["hospital_print_job_sent", "hospital-staff-1", clinicId]);
  assert.deepEqual(JSON.parse(audit.parameters[3]), { printJobId: "job-1", attemptCount: 2 });
});

test("print failures are recorded with a safe error code and operator", async () => {
  const clinicId = "clinic-1";
  const failed = { id: "job-1", clinic_id: clinicId, status: "pending", attempt_count: 2 };
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [failed] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.markFailed("job-1", {
    retryable: true, actorAccountId: "hospital-staff-1", errorCode: "PRINTER_UNAVAILABLE",
  }), { id: "job-1", status: "pending", attempt_count: 2 });
  const audit = client.calls.find(({ parameters }) => parameters?.[0] === "hospital_print_job_failed");
  assert.ok(audit);
  assert.deepEqual(audit.parameters.slice(0, 3), ["hospital_print_job_failed", "hospital-staff-1", clinicId]);
  assert.deepEqual(JSON.parse(audit.parameters[3]), {
    printJobId: "job-1", attemptCount: 2, retryable: true, errorCode: "PRINTER_UNAVAILABLE",
  });
});

test("print failure audit does not retain arbitrary error text", async () => {
  const failed = { id: "job-1", clinic_id: "clinic-1", status: "failed", attempt_count: 2 };
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [failed] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  await repository.markFailed("job-1", { errorCode: "patient Jane Doe: phone 555-0100" });

  const audit = client.calls.find(({ parameters }) => parameters?.[0] === "hospital_print_job_failed");
  assert.equal(JSON.parse(audit.parameters[3]).errorCode, "PRINT_FAILED");
});

test("print job completion rolls back if its audit record cannot be saved", async () => {
  const calls = [];
  const client = {
    calls,
    async query(sql) {
      calls.push(sql);
      if (/UPDATE print_jobs/i.test(sql)) {
        return { rows: [{ id: "job-1", clinic_id: "clinic-1", status: "sent", attempt_count: 1 }] };
      }
      if (/INSERT INTO audit_logs/i.test(sql)) throw new Error("audit storage unavailable");
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  await assert.rejects(repository.markSent("job-1", "hospital-staff-1"), /audit storage unavailable/);
  assert.ok(calls.includes("ROLLBACK"));
});

test("print queue rejects invalid batch sizes without connecting to the database", async () => {
  let connected = false;
  const repository = createSqlPrintJobRepository({ async connect() { connected = true; return createClient(); } });

  await assert.rejects(repository.claimPendingJobs(0), { code: "INVALID_PRINT_JOB_BATCH_SIZE" });
  assert.equal(connected, false);
});

test("print queue rejects invalid lease and retry limits", () => {
  const db = { async connect() { throw new Error("must not connect"); } };

  assert.throws(() => createSqlPrintJobRepository(db, { leaseMilliseconds: 0 }), RangeError);
  assert.throws(() => createSqlPrintJobRepository(db, { maxAttempts: 0 }), RangeError);
});

test("print queue returns a hospital payload only for a processing job", async () => {
  const payload = {
    job_id: "job-1", status: "processing", reservation_number: "R-000042",
    clinic_name: "Synthetic Clinic", patient_name: "Synthetic Patient", birth_date: "1985-03-14",
    event_id: 73, event_type: "rescheduled", changed_at: "2027-02-10T01:00:00.000Z",
    previous_values: { visitDate: "2027-02-10", visitTime: "09:30" },
    new_values: { visitDate: "2027-02-11", visitTime: "10:00" },
  };
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [payload] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.deepEqual(await repository.getProcessingJobPayload("job-1"), payload);
  assert.equal(client.calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  const query = client.calls.find(({ sql }) => /JOIN reservation_events/i.test(sql));
  assert.ok(query);
  assert.match(query.sql, /reservation_events\.event_type/i);
  assert.match(query.sql, /JOIN reservations/i);
  assert.match(query.sql, /JOIN clinics/i);
  assert.match(query.sql, /WHERE print_jobs\.id = \$1 AND print_jobs\.status = 'processing'/i);
  assert.doesNotMatch(query.sql, /phone_number/i);
  assert.deepEqual(query.parameters, ["job-1"]);
});

test("print queue returns null when the requested job is not processing", async () => {
  const client = createClient([{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }]);
  const repository = createSqlPrintJobRepository({ async connect() { return client; } });

  assert.equal(await repository.getProcessingJobPayload("job-1"), null);
});
