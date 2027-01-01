const { authenticateHospitalStaff } = require("../auth/authenticate-hospital-staff");
const { createSecureResponse } = require("./create-secure-response");

function requireCredentials(credentials) {
  const validLoginId = typeof credentials?.loginId === "string"
    && credentials.loginId.trim().length > 0
    && credentials.loginId.length <= 254;
  const passwordLength = typeof credentials?.password === "string"
    ? Array.from(credentials.password).length
    : 0;
  const validSecondFactor = typeof credentials?.secondFactor === "string"
    && /^\d{6}$/.test(credentials.secondFactor);
  if (!validLoginId || passwordLength === 0 || passwordLength > 1024 || !validSecondFactor) {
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

function createHospitalStaffLoginHandler(options) {
  const { authenticate = authenticateHospitalStaff, ...dependencies } = options;

  return async function hospitalStaffLoginHandler(request) {
    const credentials = requireCredentials(request?.body);
    const session = await authenticate(credentials, dependencies);
    return { ...createSecureResponse(session.id), body: {} };
  };
}

module.exports = { createHospitalStaffLoginHandler };
