const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { Script } = require("node:vm");
const test = require("node:test");

test("clinic reservation page lists the clinic's reservations and links to create one", async () => {
  const page = await readFile("dist/clinic-reservations.html", "utf8");
  const script = await readFile("dist/clinic-reservations.js", "utf8");

  assert.match(page, /id="reservations-table"/);
  assert.match(page, /href="\/clinic\/reservations\/new"/);
  assert.match(script, /api\/clinic\/reservations/);
  assert.match(script, /credentials:\s*'same-origin'/);
  new Script(script);
});

test("clinic reservation page renders API data as text and shows cancellation state", async () => {
  const script = await readFile("dist/clinic-reservations.js", "utf8");
  const nodes = new Map();
  const makeNode = () => ({
    children: [],
    textContent: "",
    disabled: false,
    classList: { add() {} },
    append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    addEventListener() {},
  });
  for (const selector of ["#reservations-body", "#reservation-message", "#previous-page", "#next-page", "#page-label"]) {
    nodes.set(selector, makeNode());
  }
  const requests = [];
  const document = {
    querySelector(selector) { return nodes.get(selector); },
    createElement() { return makeNode(); },
  };

  new Script(script).runInNewContext({
    document,
    URLSearchParams,
    fetch: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        async json() {
          return { reservations: [{
            visit_date: "2098-01-02", visit_time: "10:30:00", patient_name: "<img src=x>",
            referral_category: "test", status: "cancelled",
          }] };
        },
      };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  const rows = nodes.get("#reservations-body").children;
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].children.map(({ textContent }) => textContent), [
    "2098-01-02", "10:30", "<img src=x>", "test", "取消済み",
  ]);
  assert.match(requests[0].url, /\/api\/clinic\/reservations\?/);
  assert.equal(requests[0].options.credentials, "same-origin");
});
