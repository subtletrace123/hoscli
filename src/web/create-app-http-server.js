const { createServer } = require("node:http");
const { createSecurityHeaders } = require("./create-security-headers");

const MAX_JSON_BODY_BYTES = 16 * 1024;

function createHttpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function readJsonBody(request) {
  const contentType = request.headers["content-type"] ?? "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw createHttpError(415, "UNSUPPORTED_MEDIA_TYPE", "JSON is required");
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_JSON_BODY_BYTES) {
      throw createHttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    }
    chunks.push(chunk);
  }

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw createHttpError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw createHttpError(400, "INVALID_JSON", "Request body must be a JSON object");
  }
  return body;
}

function writeJson(response, status, body, headers = {}) {
  response.writeHead(status, {
    ...createSecurityHeaders(),
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function writeError(response, error) {
  const status = error?.status === 503
    ? 503
    : Number.isInteger(error?.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
  const publicError = status === 500
    ? { code: "INTERNAL_ERROR", message: "Internal server error" }
    : status === 503
      ? { code: "SERVICE_UNAVAILABLE", message: "Login is unavailable" }
      : {
        code: typeof error.code === "string" ? error.code : "REQUEST_REJECTED",
        message: typeof error.message === "string" ? error.message : "Request could not be processed",
      };
  writeJson(response, status, { error: publicError });
}

function hasSameOrigin(request) {
  const originHeader = request.headers.origin;
  const hostHeader = request.headers.host;
  if (typeof originHeader !== "string" || typeof hostHeader !== "string") return false;

  try {
    const origin = new URL(originHeader);
    return (
      ["http:", "https:"].includes(origin.protocol) &&
      origin.origin === originHeader &&
      origin.host.toLowerCase() === hostHeader.toLowerCase()
    );
  } catch {
    return false;
  }
}

function createAppHttpServer({ clinicLoginHandler }) {
  return createServer(async (request, response) => {
    let pathname;
    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch {
      writeError(response, createHttpError(400, "INVALID_URL", "Invalid request URL"));
      return;
    }

    if (pathname === "/healthz") {
      if (request.method !== "GET") {
        response.setHeader("allow", "GET");
        writeError(response, createHttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"));
        return;
      }
      writeJson(response, 200, { status: "ok" });
      return;
    }

    if (pathname !== "/api/clinic/login") {
      writeJson(response, 404, { error: { code: "NOT_FOUND", message: "Not Found" } });
      return;
    }
    if (request.method !== "POST") {
      response.setHeader("allow", "POST");
      writeError(response, createHttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"));
      return;
    }
    if (typeof clinicLoginHandler !== "function") {
      writeError(response, createHttpError(503, "SERVICE_UNAVAILABLE", "Login is unavailable"));
      return;
    }

    try {
      if (!hasSameOrigin(request)) {
        throw createHttpError(403, "CSRF_INVALID", "Cross-origin request rejected");
      }
      const body = await readJsonBody(request);
      const result = await clinicLoginHandler({
        method: request.method,
        path: pathname,
        headers: request.headers,
        body,
      });
      const headers = { ...result.headers };
      if (result.setCookie) headers["set-cookie"] = result.setCookie;
      writeJson(response, result.status, result.body ?? {}, headers);
    } catch (error) {
      writeError(response, error);
    }
  });
}

module.exports = { createAppHttpServer, MAX_JSON_BODY_BYTES };
