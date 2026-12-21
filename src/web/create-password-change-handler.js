const { authorizeApiRequest } = require("../auth/authorize-api-request");
const { changeClinicPassword } = require("../auth/change-clinic-password");
const { createSecureResponse } = require("./create-secure-response");

function createPasswordChangeHandler(options) {
  const { changePassword, ...dependencies } = options;

  return async function passwordChangeHandler(request) {
    authorizeApiRequest(request?.session, "password_change");
    const session = changePassword
      ? await changePassword(request.session, request.body?.newPassword)
      : await changeClinicPassword(
          request.session,
          request.body?.newPassword,
          dependencies,
          request.changedAt,
        );
    return { ...createSecureResponse(session.id), body: {} };
  };
}

module.exports = { createPasswordChangeHandler };
