const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { Script } = require("node:vm");
const test = require("node:test");

test("clinic reservation page lists the clinic's reservations and links to create one", async () => {
  const page = await readFile("dist/clinic-reservations.html", "utf8");
  const script = await readFile("dist/clinic-reservations.js", "utf8");

  assert.match(page, /id="reservations-table"/);
  assert.match(page, /id="clinic-notifications"/);
  assert.match(page, /href="\/clinic\/reservations\/new"/);
  assert.match(script, /api\/clinic\/reservations/);
  assert.match(script, /api\/clinic\/notifications/);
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
  for (const selector of [
    "#reservations-body", "#reservation-message", "#previous-page", "#next-page", "#page-label",
    "#notifications-list", "#notifications-message", "#notifications-empty",
    "#reservation-reprint-ticket", "#reprint-reservation-number", "#reprint-patient-name",
    "#reprint-referral-category", "#reprint-visit-date", "#reprint-visit-time",
    "#print-reprint-ticket", "#close-reprint-ticket",
  ]) {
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
          if (url === "/api/clinic/notifications") return { notifications: [] };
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
    "2098-01-02", "10:30", "<img src=x>", "test", "取消済み", "",
  ]);
  assert.match(requests[0].url, /\/api\/clinic\/reservations\?/);
  assert.equal(requests[0].options.credentials, "same-origin");
});

test("clinic cancellation notification can be acknowledged and remains visible as confirmed", async () => {
  const script = await readFile("dist/clinic-reservations.js", "utf8");
  const nodes = new Map();
  const makeNode = () => ({
    children: [], listeners: {}, textContent: "", hidden: false, disabled: false,
    classList: { add() {} }, append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; }, addEventListener(type, listener) { this.listeners[type] = listener; },
  });
  for (const selector of [
    "#reservations-body", "#reservation-message", "#previous-page", "#next-page", "#page-label",
    "#notifications-list", "#notifications-message", "#notifications-empty",
    "#reservation-reprint-ticket", "#reprint-reservation-number", "#reprint-patient-name",
    "#reprint-referral-category", "#reprint-visit-date", "#reprint-visit-time",
    "#print-reprint-ticket", "#close-reprint-ticket",
  ]) nodes.set(selector, makeNode());
  const notification = {
    id: "0fb74f7e-9b62-4629-970f-baa33944f85b", notification_type: "reservation_cancelled",
    reservation_number: "R-000021", visit_date: "2027-01-10", visit_time: "09:30:00", acknowledged_at: null,
  };
  const rescheduleNotification = {
    id: "a899a6f6-9b73-4d38-80bb-ff78e41a9d3e", notification_type: "reservation_rescheduled",
    reservation_number: "R-000022", visit_date: "2027-01-12", visit_time: "10:00:00", acknowledged_at: "2027-01-11T01:00:00.000Z",
  };
  const requests = [];
  let acknowledged = false;
  const document = {
    querySelector(selector) { return nodes.get(selector); },
    createElement() { return makeNode(); },
  };

  new Script(script).runInNewContext({
    document,
    URLSearchParams,
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      if (options.method === "PATCH") {
        acknowledged = true;
        return { ok: true, async json() { return { notification: { ...notification, acknowledged_at: "2027-01-10T01:00:00.000Z" } }; } };
      }
      if (url === "/api/clinic/notifications") {
        return { ok: true, async json() { return { notifications: [
          { ...notification, acknowledged_at: acknowledged ? "2027-01-10T01:00:00.000Z" : null },
          rescheduleNotification,
        ] }; } };
      }
      return { ok: true, async json() { return { reservations: [] }; } };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  const item = nodes.get("#notifications-list").children[0];
  assert.match(item.children[0].textContent, /2027-01-10.*R-000021/);
  assert.match(nodes.get("#notifications-list").children[1].children[0].textContent, /R-000022.*2027-01-12 10:00.*変更されました/);
  await item.children[1].listeners.click();

  const patchRequest = requests.find(({ options }) => options.method === "PATCH");
  assert.match(patchRequest.url, /\/api\/clinic\/notifications\/0fb74f7e-9b62-4629-970f-baa33944f85b$/);
  assert.deepEqual(JSON.parse(patchRequest.options.body), { status: "acknowledged" });
  assert.equal(nodes.get("#notifications-list").children[0].children[1].textContent, "確認済み");
  assert.match(nodes.get("#notifications-list").children[1].children[0].textContent, /R-000022.*2027-01-12 10:00.*変更されました/);
});

test("clinic reservation form sends the selected date and time and reloads the list", async () => {
  const script = await readFile("dist/clinic-reservations.js", "utf8");
  const nodes = new Map();
  const makeNode = () => ({
    children: [], listeners: {}, textContent: "", disabled: false,
    classList: { add() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    addEventListener(type, listener) { this.listeners[type] = listener; },
  });
  for (const selector of [
    "#reservations-body", "#reservation-message", "#previous-page", "#next-page", "#page-label",
    "#notifications-list", "#notifications-message", "#notifications-empty",
    "#reservation-reprint-ticket", "#reprint-reservation-number", "#reprint-patient-name",
    "#reprint-referral-category", "#reprint-visit-date", "#reprint-visit-time",
    "#print-reprint-ticket", "#close-reprint-ticket",
  ]) {
    nodes.set(selector, makeNode());
  }
  const requests = [];
  const reservation = {
    id: "reservation-1", visit_date: "2027-01-05", visit_time: "09:30:00",
    patient_name: "Synthetic Patient", referral_category: "大腸", status: "confirmed",
  };
  const document = {
    querySelector(selector) { return nodes.get(selector); },
    createElement() { return makeNode(); },
  };
  new Script(script).runInNewContext({
    document,
    URLSearchParams,
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      if (options.method === "PATCH") return { ok: true, async json() { return { reservation }; } };
      if (url === "/api/clinic/notifications") return { ok: true, async json() { return { notifications: [] }; } };
      return { ok: true, async json() { return { reservations: [reservation] }; } };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  const form = nodes.get("#reservations-body").children[0].children[5].children[0];
  const dateInput = form.children[0].children[0];
  const timeInput = form.children[1].children[0];
  dateInput.value = "2027-01-06";
  timeInput.value = "11:30";
  await form.listeners.submit({ preventDefault() {} });

  const patch = requests.find(({ options }) => options.method === "PATCH");
  assert.match(patch.url, /\/api\/clinic\/reservations\/reservation-1$/);
  assert.deepEqual(JSON.parse(patch.options.body), { visitDate: "2027-01-06", visitTime: "11:30" });
  assert.equal(requests.filter(({ options }) => !options.method).length, 3);
  assert.equal(nodes.get("#reservation-message").textContent, "予約日時を変更しました。");
});

test("clinic reservation page can submit a reschedule for a listed reservation", async () => {
  const script = await readFile("dist/clinic-reservations.js", "utf8");
  assert.match(script, /method:\s*'PATCH'/);
  assert.match(script, /visitDate/);
  assert.match(script, /visitTime/);
  assert.match(script, /api\/clinic\/reservations\//);
});

test("clinic reservation list prints the current saved reservation details", async () => {
  const page = await readFile("dist/clinic-reservations.html", "utf8");
  const script = await readFile("dist/clinic-reservations.js", "utf8");
  const { RESERVATIONS_BY_CLINIC_QUERY } = require("../src/data/reservation-queries");

  assert.match(page, /id="reservation-reprint-ticket"/);
  assert.match(script, /print-reservation/);
  assert.match(script, /window\.print\(\)/);
  assert.match(RESERVATIONS_BY_CLINIC_QUERY, /reservation_number/);
});

test("reprint preview uses the latest date and time from the clinic reservation list", async () => {
  const script = await readFile("dist/clinic-reservations.js", "utf8");
  const selectors = [
    "#reservations-body", "#reservation-message", "#previous-page", "#next-page", "#page-label",
    "#notifications-list", "#notifications-message", "#notifications-empty",
    "#reservation-reprint-ticket", "#reprint-reservation-number", "#reprint-patient-name",
    "#reprint-referral-category", "#reprint-visit-date", "#reprint-visit-time",
    "#print-reprint-ticket", "#close-reprint-ticket",
  ];
  const nodes = new Map();
  const makeNode = () => ({
    children: [], listeners: {}, textContent: "", hidden: true, disabled: false,
    classList: { add() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    addEventListener(type, listener) { this.listeners[type] = listener; },
  });
  for (const selector of selectors) nodes.set(selector, makeNode());
  const reservation = {
    id: "reservation-2", reservation_number: "R-000024", patient_name: "Synthetic Patient",
    referral_category: "大腸", visit_date: "2027-02-11", visit_time: "10:00:00", status: "confirmed",
  };
  let printCount = 0;
  const document = {
    querySelector(selector) { return nodes.get(selector); },
    createElement() { return makeNode(); },
  };
  new Script(script).runInNewContext({
    document,
    URLSearchParams,
    fetch: async (url) => ({
      ok: true,
      async json() { return url === "/api/clinic/notifications" ? { notifications: [] } : { reservations: [reservation] }; },
    }),
    window: { print() { printCount += 1; } },
  });
  await new Promise((resolve) => setImmediate(resolve));

  const actionCell = nodes.get("#reservations-body").children[0].children[5];
  actionCell.children.at(-1).listeners.click();
  assert.equal(nodes.get("#reservation-reprint-ticket").hidden, false);
  assert.equal(nodes.get("#reprint-reservation-number").textContent, "R-000024");
  assert.equal(nodes.get("#reprint-visit-date").textContent, "2027-02-11");
  assert.equal(nodes.get("#reprint-visit-time").textContent, "10:00");
  nodes.get("#print-reprint-ticket").listeners.click();
  assert.equal(printCount, 1);
});
