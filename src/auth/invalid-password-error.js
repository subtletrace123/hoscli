class InvalidPasswordError extends Error {
  constructor() {
    super("Password does not meet policy");
    this.name = "InvalidPasswordError";
    this.code = "INVALID_PASSWORD";
    this.status = 400;
  }
}

module.exports = { InvalidPasswordError };
