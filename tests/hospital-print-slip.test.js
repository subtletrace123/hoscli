const assert = require("node:assert/strict");
const test = require("node:test");

const { renderHospitalPrintSlip } = require("../src/web/render-hospital-print-slip");

const payload = {
  job_id: "d3a0fc49-77fc-41e6-a886-b8f95638eb34",
  status: "processing",
  attempt_count: 1,
  event_id: 73,
  event_type: "rescheduled",
  changed_at: new Date("2027-02-10T01:00:00.000Z"),
  previous_values: { visitDate: "2027-02-10", visitTime: "09:30" },
  new_values: { visitDate: "2027-02-11", visitTime: "10:00" },
  reservation_number: "R-000042",
  clinic_name: "青空クリニック",
  patient_name: "山田 花子",
  birth_date: "1985-03-14",
};

test("hospital print slip includes identifiers, minimum patient details, and old/new visit times", () => {
  const html = renderHospitalPrintSlip(payload);

  assert.ok(html.includes(">予約変更</dd>"));
  assert.match(html, /<html lang="ja">/);
  assert.match(html, /予約変更・訂正連絡票/);
  assert.match(html, /変更イベント番号[\s\S]*73/);
  assert.match(html, /予約番号[\s\S]*R-000042/);
  assert.match(html, /紹介元医院[\s\S]*青空クリニック/);
  assert.match(html, /患者氏名[\s\S]*山田 花子/);
  assert.match(html, /生年月日[\s\S]*1985年3月14日/);
  assert.match(html, /発行日時[\s\S]*2027年2月10日 10:00/);
  assert.match(html, /変更前来院日時[\s\S]*2027-02-10 09:30/);
  assert.match(html, /変更後来院日時[\s\S]*2027-02-11 10:00/);
  assert.match(html, /院内電子カルテへの反映が必要/);
  assert.match(html, /院内反映を確認/);
  assert.doesNotMatch(html, /電話番号|phone_number/);
});

test("hospital print slip escapes patient-controlled text before inserting it into HTML", () => {
  const html = renderHospitalPrintSlip({
    ...payload,
    clinic_name: '<img src=x onerror="alert(1)">',
    patient_name: "A&B <script>alert('x')</script>",
  });

  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /A&amp;B &lt;script&gt;alert\(&#39;x&#39;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|<img /i);
});

test("hospital print slip handles missing date and event values without emitting undefined", () => {
  const html = renderHospitalPrintSlip({
    event_id: 74,
    changed_at: null,
    previous_values: null,
    new_values: {},
    reservation_number: "R-000043",
    clinic_name: "北町医院",
    patient_name: "佐藤 太郎",
    birth_date: null,
  });

  assert.match(html, /発行日時[\s\S]*未記録/);
  assert.match(html, /生年月日[\s\S]*未記録/);
  assert.match(html, /変更前来院日時[\s\S]*未記録/);
  assert.match(html, /変更後来院日時[\s\S]*未記録/);
  assert.doesNotMatch(html, /undefined|null/);
});

test("hospital print slip includes print-only layout rules", () => {
  const html = renderHospitalPrintSlip(payload);

  assert.match(html, /@media print/);
  assert.match(html, /@page/);
});
