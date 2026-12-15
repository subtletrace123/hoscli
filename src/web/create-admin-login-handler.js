const { authenticateAdmin } = require("../auth/authenticate-admin");
const { createSecureResponse } = require("./create-secure-response");

function requireCredentials(credentials) {
  const validLoginId = typeof credentials?.loginId === "string"
    && credentials.loginId.trim().length > 0
    && credentials.loginId.length <= 254;
  const validPassword = typeof credentials?.password === "string"
    && credentials.password.length > 0
    && Array.from(credentials.password).length <= 1024;
  const validSecondFactor = typeof credentials?.secondFactor === "string"
    && /^\d{6}$/.test(credentials.secondFactor);

  if (!validLoginId || !validPassword || !validSecondFactor) {
    const error = new Error("Login credentials are invalid");
    error.status = 400;
    error.code = "INVALID_CREDENTIALS_INPUT";
    throw error;
  }

  return {
    loginId: credentials.loginId.trim(),
    password: credentials.password,
    secondFactor: credentials.secondFactor,
  };
}

function createAdminLoginHandler(options) {
  const { authenticate = authenticateAdmin, ...dependencies } = options;

  return async function adminLoginHandler(request) {
    const credentials = requireCredentials(request?.body);
    const session = await authenticate(credentials, dependencies);
    return { ...createSecureResponse(session.id), body: {} };
  };
}

module.exports = { createAdminLoginHandler };
