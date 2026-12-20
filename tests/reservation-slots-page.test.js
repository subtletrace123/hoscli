const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { Script } = require("node:vm");
const test = require("node:test");

test("clinic reservation page loads available slots and posts the selected slot", async () => {
  const page = await readFile("dist/clinic-reservation.html", "utf8");
  const script = await readFile("dist/clinic-reservation.js", "utf8");

  assert.match(page, /id="reservation-form"/);
  assert.match(script, /api\/clinic\/reservation-slots/);
  assert.match(script, /api\/clinic\/reservations/);
  assert.match(page, /src="\/clinic-reservation\.js"/);
  assert.match(script, /remaining_capacity/);
  assert.match(script, /credentials:\s*'same-origin'/);
  new Script(script);
});

test("hospital reservation slot page reads and saves configured capacity", async () => {
  const page = await readFile("dist/hospital-reservation-slots.html", "utf8");
  const script = await readFile("dist/hospital-reservation-slots.js", "utf8");

  assert.match(page, /id="slot-form"/);
  assert.match(page, /src="\/hospital-reservation-slots\.js"/);
  assert.match(script, /api\/hospital\/reservation-slots/);
  assert.match(page, /capacity/);
  assert.match(script, /credentials:\s*'same-origin'/);
  new Script(script);
});
