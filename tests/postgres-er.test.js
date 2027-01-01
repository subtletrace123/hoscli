const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

test("PostgreSQL ER図に医院と病院事務のTOTP認証情報を含める", async () => {
  const markdown = await readFile("docs/postgres-initial-er.md", "utf8");
  const mermaid = await readFile("docs/postgres-initial-er.mmd", "utf8");

  for (const diagram of [markdown, mermaid]) {
    assert.match(diagram, /ADMIN_TOTP_CREDENTIALS\s*\{/i);
    assert.match(diagram, /HOSPITAL_TOTP_CREDENTIALS\s*\{/i);
    assert.match(diagram, /ACCOUNTS\s+\|\|--o\|\s+HOSPITAL_TOTP_CREDENTIALS/i);
    assert.match(diagram, /ACCOUNTS\s+\|\|--o\|\s+ADMIN_TOTP_CREDENTIALS/i);
    assert.match(diagram, /secret_ciphertext/);
    assert.match(diagram, /last_accepted_counter/);
  }

  assert.match(markdown, /hospital_totp_credentials.*病院事務/s);
  assert.match(markdown, /復号鍵は管理者用と分けてAzure Key Vaultの`hospital-totp-encryption-key`/);
});
