const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

test("server wires the hospital print job handler into the HTTP server", async () => {
  const source = await readFile("src/server.js", "utf8");

  assert.match(source, /hospitalPrintJobsHandler:\s*runtime\.hospitalPrintJobsHandler/);
});
