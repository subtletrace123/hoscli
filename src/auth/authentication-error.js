const { HTTP_STATUS } = require("./http-status");

class AuthenticationError extends Error {
  constructor() {
    super("Authentication failed");
    this.name = "AuthenticationError";
    this.code = "INVALID_CREDENTIALS";
    this.status = HTTP_STATUS.UNAUTHORIZED;
  }
}

class LoginRestrictedError extends Error {
  constructor(retryAt) {
    super("Login temporarily restricted");
    this.name = "LoginRestrictedError";
    this.code = "LOGIN_RESTRICTED";
    this.status = HTTP_STATUS.TOO_MANY_REQUESTS;
    this.retryAt = retryAt;
  }
}

class UnauthenticatedError extends Error {
  constructor() {
    super("Authentication required");
    this.name = "UnauthenticatedError";
    this.code = "UNAUTHENTICATED";
    this.status = HTTP_STATUS.UNAUTHORIZED;
  }
}

module.exports = {
  AuthenticationError,
  LoginRestrictedError,
  UnauthenticatedError,
};

