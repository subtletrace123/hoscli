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

test("clinic reservation confirmation displays a printable appointment notice", async () => {
  const page = await readFile("dist/clinic-reservation.html", "utf8");
  const script = await readFile("dist/clinic-reservation.js", "utf8");
  const styles = await readFile("dist/styles.css", "utf8");

  assert.match(page, /id="reservation-completion"/);
  assert.match(page, /id="print-reservation"/);
  assert.match(page, /id="ticket-visit-time"/);
  assert.match(page, /診察開始時刻ではありません/);
  assert.match(page, /紹介状と、この印刷した予約案内/);
  assert.match(script, /reservation_number/);
  assert.match(script, /window\.print\(\)/);
  assert.match(styles, /@media print/);
});

test("successful reservation displays the saved appointment details and prints on request", async () => {
  const script = await readFile("dist/clinic-reservation.js", "utf8");
  const nodes = new Map();
  const makeNode = () => ({
    listeners: {}, textContent: "", className: "form-message", hidden: false, disabled: false,
    classList: { add() {} },
    addEventListener(type, listener) { this.listeners[type] = listener; },
    replaceChildren() {}, reset() {}, reportValidity() { return true; },
  });
  const ids = [
    "#visit-date", "#referral-category", "#visit-time", "#reservation-form", "#form-message",
    "#reservation-completion", "#print-reservation", "#ticket-reservation-number", "#ticket-patient-name",
    "#ticket-referral-category", "#ticket-visit-date", "#ticket-visit-time",
  ];
  for (const id of ids) nodes.set(id, makeNode());
  const body = {
    visitDate: "2027-01-05", visitTime: "09:30", referralCategory: "大腸",
    patientName: "<script>alert(1)</script>", birthDate: "1980-01-01",
  };
  let printCount = 0;
  let postedOptions;
  const document = { querySelector(selector) { return nodes.get(selector); } };
  new Script(script).runInNewContext({
    document,
    FormData: class { constructor() { return new Map(Object.entries(body)); } },
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    crypto: { randomUUID: () => "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1" },
    fetch: async (_url, options) => {
      postedOptions = options;
      return {
        ok: true,
        async json() {
          return { reservation: {
            reservation_number: "R-000042", patient_name: body.patientName,
            referral_category: body.referralCategory,
          } };
        },
      };
    },
    window: { print() { printCount += 1; } },
  });

  await nodes.get("#reservation-form").listeners.submit({ preventDefault() {} });
  assert.equal(postedOptions.headers["Idempotency-Key"], "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1");
  assert.equal(nodes.get("#reservation-form").hidden, true);
  assert.equal(nodes.get("#reservation-completion").hidden, false);
  assert.equal(nodes.get("#ticket-reservation-number").textContent, "R-000042");
  assert.equal(nodes.get("#ticket-patient-name").textContent, body.patientName);
  assert.equal(nodes.get("#ticket-visit-date").textContent, body.visitDate);
  assert.equal(nodes.get("#ticket-visit-time").textContent, body.visitTime);
  assert.equal(printCount, 0);
  nodes.get("#print-reservation").listeners.click();
  assert.equal(printCount, 1);
});

test("reservation submission reuses its idempotency key after a network failure", async () => {
  const script = await readFile("dist/clinic-reservation.js", "utf8");
  const nodes = new Map();
  const makeNode = () => ({
    listeners: {}, textContent: "", className: "form-message", hidden: false,
    classList: { add() {} }, addEventListener(type, listener) { this.listeners[type] = listener; },
    replaceChildren() {}, reportValidity() { return true; },
  });
  for (const id of [
    "#visit-date", "#referral-category", "#visit-time", "#reservation-form", "#form-message",
    "#reservation-completion", "#print-reservation", "#ticket-reservation-number", "#ticket-patient-name",
    "#ticket-referral-category", "#ticket-visit-date", "#ticket-visit-time",
  ]) nodes.set(id, makeNode());
  const body = {
    visitDate: "2027-01-05", visitTime: "09:30", referralCategory: "general",
    patientName: "Synthetic Patient", birthDate: "1980-01-01",
  };
  const keys = [];
  let calls = 0;
  new Script(script).runInNewContext({
    document: { querySelector(selector) { return nodes.get(selector); } },
    FormData: class { constructor() { return new Map(Object.entries(body)); } },
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    crypto: { randomUUID() { return "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1"; } },
    fetch: async (_url, options) => {
      calls += 1;
      keys.push(options.headers["Idempotency-Key"]);
      if (calls === 1) throw new Error("temporary network failure");
      return { ok: true, async json() { return { reservation: { reservation_number: "R-000001" } }; } };
    },
    window: { print() {} },
  });
  const submit = nodes.get("#reservation-form").listeners.submit;

  await submit({ preventDefault() {} });
  await submit({ preventDefault() {} });

  assert.equal(calls, 2);
  assert.deepEqual(keys, ["8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1", "8b6a8e7c-2c2a-4bb1-9f5d-d3704f4c32c1"]);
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
