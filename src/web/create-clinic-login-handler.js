const { authenticateClinic } = require("../auth/authenticate-clinic");
const { SESSION_ACCESS } = require("../auth/session-access");
const { createSecureResponse } = require("./create-secure-response");

function requireCredentials(credentials) {
  const validLoginId =
    typeof credentials?.loginId === "string" &&
    credentials.loginId.trim().length > 0 &&
    credentials.loginId.length <= 254;
  const passwordLength =
    typeof credentials?.password === "string"
      ? Array.from(credentials.password).length
      : 0;

  if (!validLoginId || passwordLength === 0 || passwordLength > 1024) {
    const error = new Error("Login credentials are invalid");
    error.status = 400;
    error.code = "INVALID_CREDENTIALS_INPUT";
    throw error;
  }
  return { loginId: credentials.loginId.trim(), password: credentials.password };
}

function createClinicLoginHandler(options) {
  const { authenticate = authenticateClinic, ...dependencies } = options;

  return async function clinicLoginHandler(request) {
    const credentials = requireCredentials(request?.body);
    const session = await authenticate(credentials, dependencies);
    return {
      ...createSecureResponse(session.id),
      body: {
        passwordChangeRequired:
          session.access === SESSION_ACCESS.PASSWORD_CHANGE_ONLY,
      },
    };
  };
}

module.exports = { createClinicLoginHandler };
