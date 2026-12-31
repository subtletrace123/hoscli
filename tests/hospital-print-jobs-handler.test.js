const assert = require("node:assert/strict");
const test = require("node:test");

const { createHospitalPrintJobsHandler } = require("../src/web/create-hospital-print-jobs-handler");

const hospitalSession = { accountId: "hospital-staff-1", role: "hospital_staff" };
const printJobId = "d3a0fc49-77fc-41e6-a886-b8f95638eb34";
const payload = {
  event_id: 73,
  event_type: "rescheduled",
  changed_at: new Date("2027-02-10T01:00:00.000Z"),
  previous_values: { visitDate: "2027-02-10", visitTime: "09:30" },
  new_values: { visitDate: "2027-02-11", visitTime: "10:00" },
  reservation_number: "R-000042",
  clinic_name: "Synthetic Clinic",
  patient_name: "Synthetic Patient",
  birth_date: "1985-03-14",
};

test("hospital print jobs require a hospital session", async () => {
  const handler = createHospitalPrintJobsHandler({ repository: {} });

  await assert.rejects(
    handler({ method: "POST", action: "claim", session: { accountId: "clinic-1", role: "clinic" } }),
    { status: 403, code: "FORBIDDEN" },
  );
});

test("hospital staff can claim pending print jobs with a bounded batch size", async () => {
  let receivedLimit;
  let receivedActor;
  const jobs = [{ id: printJobId, status: "processing" }];
  const handler = createHospitalPrintJobsHandler({
    repository: { async claimPendingJobs(limit, actor) { receivedLimit = limit; receivedActor = actor; return jobs; } },
  });

  assert.deepEqual(await handler({ method: "POST", action: "claim", session: hospitalSession, body: { limit: 2 } }), {
    status: 200,
    body: { jobs },
  });
  assert.equal(receivedLimit, 2);
  assert.equal(receivedActor, hospitalSession.accountId);
});

test("hospital staff can retrieve printable HTML only for a processing print job", async () => {
  const handler = createHospitalPrintJobsHandler({
    repository: { async getProcessingJobPayload(jobId) { assert.equal(jobId, printJobId); return payload; } },
  });

  const result = await handler({ method: "GET", action: "slip", printJobId, session: hospitalSession });
  assert.equal(result.status, 200);
  assert.match(result.contentType, /text\/html/);
  assert.match(result.body, /R-000042/);
});

test("hospital staff cannot retrieve another or completed job slip", async () => {
  const handler = createHospitalPrintJobsHandler({
    repository: { async getProcessingJobPayload() { return null; } },
  });

  await assert.rejects(
    handler({ method: "GET", action: "slip", printJobId, session: hospitalSession }),
    { status: 404, code: "NOT_FOUND" },
  );
});

test("hospital staff can mark a processing print job sent after printing", async () => {
  let markedJobId;
  let markedActor;
  const resultJob = { id: printJobId, status: "sent", attempt_count: 1 };
  const handler = createHospitalPrintJobsHandler({
    repository: { async markSent(jobId, actor) { markedJobId = jobId; markedActor = actor; return resultJob; } },
  });

  assert.deepEqual(await handler({
    method: "PATCH", action: "result", printJobId, session: hospitalSession, body: { printed: true },
  }), { status: 200, body: { job: resultJob } });
  assert.equal(markedJobId, printJobId);
  assert.equal(markedActor, hospitalSession.accountId);
});

test("hospital staff can record a print failure for retry with a safe error code", async () => {
  let failure;
  const job = { id: printJobId, status: "pending", attempt_count: 1 };
  const handler = createHospitalPrintJobsHandler({
    repository: { async markFailed(jobId, options) { failure = { jobId, options }; return job; } },
  });

  assert.deepEqual(await handler({
    method: "PATCH", action: "result", printJobId, session: hospitalSession, body: { failed: true },
  }), { status: 200, body: { job } });
  assert.deepEqual(failure, {
    jobId: printJobId,
    options: { retryable: true, actorAccountId: hospitalSession.accountId, errorCode: "PRINT_FAILED" },
  });
});

test("hospital print jobs reject malformed claim limits and print confirmations", async () => {
  const handler = createHospitalPrintJobsHandler({ repository: {} });

  await assert.rejects(
    handler({ method: "POST", action: "claim", session: hospitalSession, body: { limit: 0 } }),
    { status: 400, code: "INVALID_PRINT_JOB_REQUEST" },
  );
  await assert.rejects(
    handler({ method: "PATCH", action: "result", printJobId, session: hospitalSession, body: {} }),
    { status: 400, code: "INVALID_PRINT_JOB_REQUEST" },
  );
});
