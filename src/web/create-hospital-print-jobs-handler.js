const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { MAX_BATCH_SIZE, DEFAULT_BATCH_SIZE } = require("../data/create-sql-print-job-repository");
const { renderHospitalPrintSlip } = require("./render-hospital-print-slip");

function requestError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function isPrintJobId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function createHospitalPrintJobsHandler({ repository }) {
  return async function hospitalPrintJobsHandler(request) {
    authorizeApiRequest(request?.session, "hospital");

    if (request.action === "claim" && request.method === "POST") {
      const limit = request.body?.limit ?? DEFAULT_BATCH_SIZE;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
        throw requestError(400, "INVALID_PRINT_JOB_REQUEST", "Invalid print job request");
      }
      const jobs = await repository.claimPendingJobs(limit, request.session.accountId);
      return { status: 200, body: { jobs } };
    }

    if (!isPrintJobId(request.printJobId)) {
      throw requestError(404, "NOT_FOUND", "Print job not found");
    }

    if (request.action === "slip" && request.method === "GET") {
      const payload = await repository.getProcessingJobPayload(request.printJobId);
      if (payload === null) throw requestError(404, "NOT_FOUND", "Print job not found");
      return {
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: renderHospitalPrintSlip(payload),
      };
    }

    if (request.action === "result" && request.method === "PATCH") {
      if (!request.body || Object.keys(request.body).length !== 1
        || (request.body.printed !== true && request.body.failed !== true)) {
        throw requestError(400, "INVALID_PRINT_JOB_REQUEST", "Print confirmation is required");
      }
      const job = request.body.printed === true
        ? await repository.markSent(request.printJobId, request.session.accountId)
        : request.body.failed === true
          ? await repository.markFailed(request.printJobId, {
            retryable: true,
            actorAccountId: request.session.accountId,
            errorCode: "PRINT_FAILED",
          })
          : null;
      if (job === null) throw requestError(404, "NOT_FOUND", "Print job not found");
      return { status: 200, body: { job } };
    }

    throw requestError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  };
}

module.exports = { createHospitalPrintJobsHandler };
