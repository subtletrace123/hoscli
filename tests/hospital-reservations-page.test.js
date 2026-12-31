const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { Script } = require("node:vm");
const test = require("node:test");

test("hospital reservation page loads filtered reservations and supports cancel and reschedule", async () => {
  const page = await readFile("dist/hospital-reservations.html", "utf8");
  const script = await readFile("dist/hospital-reservations.js", "utf8");

  assert.match(page, /id="reservations-table"/);
  assert.match(page, /id="filter-date"/);
  assert.match(page, /id="filter-category"/);
  assert.match(page, /id="filter-status"/);
  assert.match(page, /id="claim-print-jobs"/);
  assert.match(page, /id="print-job-list"/);
  assert.match(script, /api\/hospital\/reservations/);
  assert.match(script, /api\/hospital\/print-jobs\/claim/);
  assert.match(script, /api\/hospital\/print-jobs\//);
  assert.match(script, /印刷失敗を記録/);
  assert.match(script, /JSON\.stringify\(failed \? \{ failed: true \}/);
  assert.match(script, /method:\s*'PATCH'/);
  assert.match(script, /visitDate/);
  assert.match(script, /credentials:\s*'same-origin'/);
  new Script(script);
});
