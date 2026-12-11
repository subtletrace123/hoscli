const path = require("node:path");
const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

async function runMigrationsCommand({
  createPool = createPostgresPool,
  runMigrations = runPostgresMigrations,
  migrationsDirectory = path.join(__dirname, "..", "migrations"),
} = {}) {
  const pool = createPool();
  try {
    return await runMigrations(pool, migrationsDirectory);
  } finally {
    await pool.end();
  }
}

async function main() {
  const applied = await runMigrationsCommand();
  if (applied.length === 0) {
    process.stdout.write("No pending database migrations.\n");
  } else {
    process.stdout.write(`Applied migrations: ${applied.join(", ")}\n`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Database migration failed (${error.code ?? error.name}).\n`);
    process.exitCode = 1;
  });
}

module.exports = { runMigrationsCommand };
