import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const page = fs.readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('../dist/styles.css', import.meta.url), 'utf8');
const clinicScript = fs.readFileSync(new URL('../dist/clinic-login.js', import.meta.url), 'utf8');
const hospitalPage = fs.readFileSync(new URL('../dist/hospital-login.html', import.meta.url), 'utf8');
const hospitalScript = fs.readFileSync(new URL('../dist/hospital-login.js', import.meta.url), 'utf8');
const { Script } = await import('node:vm');

test('医院ログイン画面に必要な入力と初期パスワード案内がある', () => {
  assert.match(page, /name="loginId"/);
  assert.match(page, /name="password"/);
  assert.match(page, /初期パスワード/);
  assert.match(page, /maxlength="64"/);
  assert.match(page, /4時間/);
  assert.match(page, /自院予約/);
  assert.match(page, /患者.*ログイン.*不要|患者ログイン.*なし/);
  assert.match(page, /src="\/clinic-login\.js"/);
  assert.doesNotMatch(page, /<script>\s/);
  assert.match(clinicScript, /api\/clinic\/login/);
  assert.match(clinicScript, /passwordChangeRequired/);
  assert.match(clinicScript, /clinic\/password-change/);
  assert.match(clinicScript, /clinic\/reservations(?:'|\")/);
  assert.match(clinicScript, /credentials:\s*'same-origin'/);
  new Script(clinicScript);
});

test('病院事務ログインはAPI認証後に予約管理へ進む', () => {
  assert.match(hospitalPage, /name="loginId"/);
  assert.match(hospitalPage, /name="password"/);
  assert.match(hospitalPage, /src="\/hospital-login\.js"/);
  assert.match(hospitalScript, /api\/hospital\/login/);
  assert.match(hospitalScript, /hospital\/reservations/);
  assert.doesNotMatch(hospitalScript, /hospital\/reservation-slots/);
  assert.match(hospitalScript, /credentials:\s*'same-origin'/);
  new Script(hospitalScript);
});

test('病院サイトの印象を反映した配色トークンがある', () => {
  assert.match(styles, /--navy:\s*#123b5d/i);
  assert.match(styles, /--blue-soft:\s*#eaf5f8/i);
});
