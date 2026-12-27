const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { Script } = require("node:vm");
const test = require("node:test");

test("initial password change page posts the new password and returns to reservation entry", async () => {
  const page = await readFile("dist/clinic-password-change.html", "utf8");
  const script = await readFile("dist/clinic-password-change.js", "utf8");

  assert.match(page, /id="password-change-form"/);
  assert.match(page, /name="newPassword"/);
  assert.match(page, /minlength="8"/);
  assert.match(script, /api\/clinic\/password-change/);
  assert.match(script, /clinic\/reservations(?:'|\")/);
  assert.match(script, /credentials:\s*'same-origin'/);
  new Script(script);
});
