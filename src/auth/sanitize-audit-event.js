const AUDIT_SECRET_FIELDS = Object.freeze([
  "password",
  "passwordHash",
  "secondFactor",
  "token",
  "accessToken",
]);
const SECRET_FIELDS = new Set(AUDIT_SECRET_FIELDS);

function sanitizeValue(value) {
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SECRET_FIELDS.has(key))
      .map(([key, nestedValue]) => [key, sanitizeValue(nestedValue)]),
  );
}

function sanitizeAuditEvent(event) {
  return Object.fromEntries(
    Object.entries(event)
      .filter(([key]) => !SECRET_FIELDS.has(key))
      .map(([key, value]) => [key, sanitizeValue(value)]),
  );
}

module.exports = { sanitizeAuditEvent, AUDIT_SECRET_FIELDS };
