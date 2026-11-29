const assert = require("node:assert/strict");
const { readFile, stat } = require("node:fs/promises");
const test = require("node:test");
const path = require("node:path");

const documentPath = path.join(
  __dirname,
  "..",
  "HosCli_3層構成_ER図_2026-11-08.html",
);
const markdownPath = path.join(
  __dirname,
  "..",
  "HosCli_3層構成_ER図_2026-11-08.md",
);
const mermaidSources = {
  architecture: path.join(__dirname, "..", "hoscli-supabase-architecture.mmd"),
  authentication: path.join(__dirname, "..", "hoscli-supabase-auth-er.mmd"),
  reservation: path.join(__dirname, "..", "hoscli-supabase-reservation-er.mmd"),
};
const inlineVisualizationPath = path.join(
  __dirname,
  "..",
  "hoscli-er-inline.html",
);
const wordDocumentPath = path.join(
  __dirname,
  "..",
  "HosCli_Supabase_3層構成_ER図_2026-11-08.docx",
);

test("3層構成とER図をブラウザで読めるHTML文書として提供する", async () => {
  const html = await readFile(documentPath, "utf8");

  assert.match(html, /第1層：利用者のPC・ブラウザ/);
  assert.match(html, /Node\.js APIサーバー/);
  assert.match(html, /PostgreSQL/);
  assert.match(html, /ER図その1：ログイン関係/);
  assert.match(html, /ER図その2：予約・変更・印刷/);
  assert.match(html, /--clinic:/);
  assert.match(html, /--hospital:/);
  assert.match(html, /--admin:/);
  assert.match(html, /Supabase Auth/);
  assert.match(html, /Row Level Security|RLS/);
  assert.match(html, /<svg[^>]+class="er-diagram"/);
  assert.match(
    html,
    /data-from="auth\.users" data-to="profiles" data-cardinality="1:1"/,
  );
  assert.match(
    html,
    /data-from="clinics" data-to="reservations" data-cardinality="1:0\.\.N"/,
  );
  assert.match(
    html,
    /data-from="reservation_events" data-to="print_jobs" data-cardinality="1:0\.\.1"/,
  );
  assert.match(
    html,
    /data-from="print_jobs" data-to="print_attempts" data-cardinality="1:0\.\.N"/,
  );
});

test("Markdown版にもSupabaseのEntity・Relationship・Cardinalityを残す", async () => {
  const markdown = await readFile(markdownPath, "utf8");

  assert.match(markdown, /auth\.users/);
  assert.match(markdown, /clinic_memberships/);
  assert.match(markdown, /AUTH_USERS \|\|--\|\| PROFILES/);
  assert.match(markdown, /CLINICS \|\|--o\{ RESERVATIONS/);
  assert.match(markdown, /RESERVATION_EVENTS \|\|--o\| PRINT_JOBS/);
  assert.match(markdown, /PRINT_JOBS \|\|--o\{ PRINT_ATTEMPTS/);
});

test("3層構成と2種類のER図を単独のMermaidソースとして提供する", async () => {
  const architecture = await readFile(mermaidSources.architecture, "utf8");
  const authentication = await readFile(mermaidSources.authentication, "utf8");
  const reservation = await readFile(mermaidSources.reservation, "utf8");

  assert.match(architecture, /^flowchart TB/);
  assert.match(architecture, /Supabase Auth/);
  assert.match(authentication, /^erDiagram/);
  assert.match(authentication, /AUTH_USERS \|\|--\|\| PROFILES/);
  assert.match(reservation, /^erDiagram/);
  assert.match(reservation, /RESERVATION_EVENTS \|\|--o\| PRINT_JOBS/);
  assert.match(reservation, /PRINT_JOBS \|\|--o\{ PRINT_ATTEMPTS/);
});

test("ER図を会話内表示用のHTMLフラグメントとして提供する", async () => {
  const fragment = await readFile(inlineVisualizationPath, "utf8");

  assert.doesNotMatch(fragment, /<!doctype|<html|<body/i);
  assert.match(fragment, /id="hoscli-er-inline"/);
  assert.match(fragment, /Supabase Auth/);
  assert.match(fragment, /0\.\.N/);
  assert.match(fragment, /予約・変更・印刷ER/);
});

test("3層構成とER図を画像で確認できるWord文書を提供する", async () => {
  const file = await readFile(wordDocumentPath);
  const metadata = await stat(wordDocumentPath);

  assert.equal(file.subarray(0, 2).toString("ascii"), "PK");
  assert.ok(metadata.size > 100_000);
});
