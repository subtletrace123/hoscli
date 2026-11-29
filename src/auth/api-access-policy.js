const {
  SCREEN_ROLES,
  PASSWORD_CHANGE_SCREEN,
} = require("./screen-access-policy");
const { createApiAccessPolicy } = require("./create-api-access-policy");

const PASSWORD_CHANGE_API = "password_change";
const API_TARGET_SCREENS = Object.freeze({
  ...createApiAccessPolicy(SCREEN_ROLES),
  [PASSWORD_CHANGE_API]: PASSWORD_CHANGE_SCREEN,
});

module.exports = { API_TARGET_SCREENS, PASSWORD_CHANGE_API };
