const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

test("hospital login requires an authenticator code", async () => {
  const page = await readFile("dist/hospital-login.html", "utf8");

  assert.match(page, /name="secondFactor"/);
  assert.match(page, /autocomplete="one-time-code"/);
  assert.match(page, /pattern="\[0-9\]\{6\}"/);
});

test("hospital TOTP setup guide documents enrollment and the separate encryption key", async () => {
  const guide = await readFile("docs/hospital-totp-setup.md", "utf8");
  const bicep = await readFile("infra/dev/main.bicep", "utf8");
  const readme = await readFile("README.md", "utf8");

  assert.match(guide, /HOSPITAL_TOTP_ENCRYPTION_KEY/);
  assert.match(guide, /enroll-hospital-staff-totp\.js/);
  assert.match(guide, /RLS/);
  assert.match(bicep, /HOSPITAL_TOTP_ENCRYPTION_KEY:\s*'@Microsoft\.KeyVault\(VaultName=\$\{keyVaultName\};SecretName=hospital-totp-encryption-key\)'/);
  assert.match(readme, /Hospital staff TOTP setup/);
});

test("hospital TOTP secrets are account-scoped and cannot be written by the runtime role", async () => {
  const migration = await readFile("migrations/0022_hospital_totp_credentials.sql", "utf8");

  assert.match(migration, /CREATE TABLE hospital_totp_credentials/i);
  assert.match(migration, /secret_ciphertext text NOT NULL/i);
  assert.match(migration, /ALTER TABLE hospital_totp_credentials ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /FOR SELECT TO hoscli_app[\s\S]*app\.account_id/i);
  assert.match(migration, /FOR UPDATE TO hoscli_app[\s\S]*app\.account_id/i);
  assert.match(migration, /GRANT SELECT \(account_id, secret_ciphertext, last_accepted_counter\),\s+UPDATE \(last_accepted_counter\) ON hospital_totp_credentials TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|DELETE|TRUNCATE)[^;]*ON hospital_totp_credentials/i);
});
