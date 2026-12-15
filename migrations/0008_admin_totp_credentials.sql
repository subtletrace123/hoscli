CREATE TABLE admin_totp_credentials (
  account_id uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  secret_ciphertext text NOT NULL CHECK (length(secret_ciphertext) BETWEEN 1 AND 512),
  last_accepted_counter bigint NOT NULL DEFAULT -1 CHECK (last_accepted_counter >= -1),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT (account_id, secret_ciphertext, last_accepted_counter),
  UPDATE (last_accepted_counter) ON admin_totp_credentials TO hoscli_app;

ALTER TABLE admin_totp_credentials ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE admin_totp_credentials IS
  'Admin TOTP secrets encrypted with an external Key Vault key. Only the migration role provisions credentials; the runtime role is account-scoped by RLS.';

CREATE POLICY admin_totp_credentials_account_scope ON admin_totp_credentials
  FOR SELECT TO hoscli_app
  USING (account_id = NULLIF(current_setting('app.account_id', true), '')::uuid);

CREATE POLICY admin_totp_credentials_counter_update ON admin_totp_credentials
  FOR UPDATE TO hoscli_app
  USING (account_id = NULLIF(current_setting('app.account_id', true), '')::uuid)
  WITH CHECK (account_id = NULLIF(current_setting('app.account_id', true), '')::uuid);
