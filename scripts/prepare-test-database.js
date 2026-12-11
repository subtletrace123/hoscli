const { Client } = require("pg");

async function prepareTestDatabase({
  connectionString = process.env.DATABASE_URL,
  ClientClass = Client,
} = {}) {
  if (typeof connectionString !== "string" || connectionString.trim() === "") {
    throw new Error("DATABASE_URL is required to prepare the test database");
  }

  const client = new ClientClass({ connectionString });
  try {
    await client.connect();
    const role = await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'hoscli_app'");
    if (role.rows.length === 0) {
      await client.query("CREATE ROLE hoscli_app NOLOGIN");
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  prepareTestDatabase().catch((error) => {
    process.stderr.write(`Test database preparation failed (${error.code ?? error.name}).\n`);
    process.exitCode = 1;
  });
}

module.exports = { prepareTestDatabase };
