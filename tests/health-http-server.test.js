const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createHealthHttpServer } = require("../src/web/create-health-http-server");

test("health endpoint returns a minimal response without exposing runtime details", async (t) => {
  const server = createHealthHttpServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const response = await fetch(`http://127.0.0.1:${server.address().port}/healthz`);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("health server returns 404 for other paths", async (t) => {
  const server = createHealthHttpServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);

  assert.equal(response.status, 404);
  assert.equal(await response.text(), "Not Found");
});
