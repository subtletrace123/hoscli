const { readFile, readdir } = require("node:fs/promises");
const path = require("node:path");

const MIGRATION_LOCK_NAMESPACE = 1213427283;
const MIGRATION_LOCK_ID = 1;

async function runPostgresMigrations(pool, migrationDirectory) {
  const client = await pool.connect();
  const applied = [];
  let lockAcquired = false;

  try {
    await client.query(`SELECT pg_advisory_lock(${MIGRATION_LOCK_NAMESPACE}, ${MIGRATION_LOCK_ID})`);
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const files = (await readdir(migrationDirectory))
      .filter((file) => /^\d+.*\.sql$/i.test(file))
      .sort();

    for (const version of files) {
      const existing = await client.query(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [version],
      );
      if (existing.rows.length > 0) continue;

      const sql = await readFile(path.join(migrationDirectory, version), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [version],
        );
        await client.query("COMMIT");
        applied.push(version);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }

    return applied;
  } finally {
    try {
      if (lockAcquired) {
        await client.query(`SELECT pg_advisory_unlock(${MIGRATION_LOCK_NAMESPACE}, ${MIGRATION_LOCK_ID})`);
      }
    } finally {
      client.release();
    }
  }
}

module.exports = { runPostgresMigrations };
