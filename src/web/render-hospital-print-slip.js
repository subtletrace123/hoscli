function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function present(value) {
  if (value === null || value === undefined || value === "") return "未記録";
  return String(value);
}

function formatDate(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return `${value.getUTCFullYear()}年${value.getUTCMonth() + 1}月${value.getUTCDate()}日`;
  }
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(value ?? ""));
  if (!match) return present(value);
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

function formatTimestamp(value) {
  if (value === null || value === undefined || value === "") return "未記録";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.valueOf())) return present(value);
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function visitDateTime(values) {
  if (!values || typeof values !== "object") return "未記録";
  const date = values.visitDate ?? values.visit_date;
  const time = values.visitTime ?? values.visit_time;
  if (date === undefined && time === undefined) return "未記録";
  const normalizedTime = time === undefined || time === null || time === ""
    ? "未記録"
    : String(time).slice(0, 5);
  return `${date === undefined || date === null || date === "" ? "未記録" : present(date)} ${normalizedTime}`;
}

function eventTypeLabel(value) {
  const labels = {
    created: "予約登録",
    updated: "予約更新",
    corrected: "予約訂正",
    cancelled: "予約取消",
    rescheduled: "予約変更",
  };
  return labels[value] ?? "その他";
}

function row(label, value) {
  return `<div class="slip-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
}

function renderHospitalPrintSlip(payload = {}) {
  const data = payload && typeof payload === "object" ? payload : {};
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>予約変更・訂正連絡票</title>
  <style>
    :root{color-scheme:light;font-family:"Yu Gothic","Meiryo",sans-serif;color:#17212b;background:#fff}
    body{margin:0;padding:24px}
    main{max-width:760px;margin:0 auto}
    h1{font-size:25px;margin:0 0 8px}
    .instruction{margin:0 0 22px;font-weight:700}
    dl{margin:0;border-top:1px solid #66717d}
    .slip-row{display:grid;grid-template-columns:190px 1fr;border-bottom:1px solid #aeb6bf;min-height:42px}
    dt,dd{margin:0;padding:11px 12px}
    dt{font-weight:700;background:#f1f4f6}
    dd{overflow-wrap:anywhere}
    .confirmation{margin-top:28px;padding-top:14px;border-top:1px solid #66717d}
    .confirmation label{display:inline-flex;align-items:center;gap:10px;margin-top:18px}
    .confirmation input{width:20px;height:20px}
    .no-print{margin-top:22px;padding:9px 18px}
    @page{size:A4;margin:14mm}
    @media print{body{padding:0}main{max-width:none}.no-print{display:none!important}.slip-row{break-inside:avoid}}
    @media(max-width:560px){body{padding:16px}.slip-row{grid-template-columns:1fr}dt{padding-bottom:4px}dd{padding-top:4px}}
  </style>
</head>
<body>
  <main>
    <h1>HosCli 予約変更・訂正連絡票</h1>
    <p class="instruction">次の内容を院内電子カルテへ反映してください。</p>
    <dl>
      ${row("変更イベント番号", present(data.event_id))}
      ${row("変更種別", eventTypeLabel(data.event_type))}
      ${row("予約番号", present(data.reservation_number))}
      ${row("発行日時", formatTimestamp(data.changed_at))}
      ${row("紹介元医院", present(data.clinic_name))}
      ${row("患者氏名", present(data.patient_name))}
      ${row("生年月日", formatDate(data.birth_date))}
      ${row("変更前来院日時", visitDateTime(data.previous_values))}
      ${row("変更後来院日時", visitDateTime(data.new_values))}
    </dl>
    <section class="confirmation" aria-label="院内反映の確認">
      <strong>院内電子カルテへの反映が必要です。</strong>
      <label><input type="checkbox">院内反映を確認</label>
    </section>
    <button class="no-print" type="button" onclick="window.print()">この連絡票を印刷</button>
  </main>
</body>
</html>`;
}

module.exports = { renderHospitalPrintSlip };
