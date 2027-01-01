const ACCOUNT_TOTP_CONFIG = Object.freeze({
  admin: Object.freeze({ tableName: "admin_totp_credentials", role: "admin" }),
  hospital_staff: Object.freeze({ tableName: "hospital_totp_credentials", role: "hospital_staff" }),
});

async function withAccountScope(db, accountId, operation) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.account_id', $1, true)", [accountId]);
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function createSqlAccountTotpCredentialRepository(db, role) {
  const config = ACCOUNT_TOTP_CONFIG[role];
  if (!config) throw new Error("Unsupported TOTP account role");

  return {
    async findByAccountId(accountId) {
      return withAccountScope(db, accountId, async (client) => {
        const result = await client.query(
          `SELECT account_id, secret_ciphertext, last_accepted_counter
           FROM ${config.tableName}
           WHERE account_id = $1`,
          [accountId],
        );
        const row = result.rows[0];
        return row ? {
          encryptedSecret: row.secret_ciphertext,
          lastAcceptedCounter: row.last_accepted_counter,
        } : null;
      });
    },

    async acceptCounter(accountId, counter) {
      return withAccountScope(db, accountId, async (client) => {
        const result = await client.query(
          `UPDATE ${config.tableName}
           SET last_accepted_counter = $2
           WHERE account_id = $1 AND last_accepted_counter < $2
           RETURNING account_id`,
          [accountId, counter],
        );
        return result.rows.length > 0;
      });
    },

    async enrollForAccount(accountId, encryptedSecret, createdAt) {
      return withAccountScope(db, accountId, async (client) => {
        await client.query(
          `INSERT INTO ${config.tableName} (account_id, secret_ciphertext, last_accepted_counter, created_at)
           VALUES ($1, $2, -1, $3)
           ON CONFLICT (account_id) DO UPDATE SET
             secret_ciphertext = EXCLUDED.secret_ciphertext,
             last_accepted_counter = -1,
             created_at = EXCLUDED.created_at`,
          [accountId, encryptedSecret, createdAt],
        );
        await client.query(
          `INSERT INTO audit_logs (event_type, account_id, created_at, details)
           VALUES ('${role}_totp_credential_configured', $1, $2, $3::jsonb)`,
          [accountId, createdAt, JSON.stringify({ role })],
        );
      });
    },
  };
}

module.exports = { createSqlAccountTotpCredentialRepository };
