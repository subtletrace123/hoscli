const { Pool } = require("pg");

function createPostgresPool(options = {}) {
  const environment = options.environment ?? process.env;
  const connectionString = options.connectionString ?? environment.DATABASE_URL;
  const sslMode = options.sslMode ?? environment.PGSSLMODE ?? "require";
  const PoolClass = options.PoolClass ?? Pool;

  if (typeof connectionString !== "string" || connectionString.trim() === "") {
    throw new Error("DATABASE_URL is required");
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL");
  }
  if (["sslmode", "sslcert", "sslkey", "sslrootcert"].some((key) => parsedUrl.searchParams.has(key))) {
    throw new Error("SSL settings must use PGSSLMODE, not DATABASE_URL query options");
  }

  if (!["require", "disable"].includes(sslMode)) {
    throw new Error("PGSSLMODE must be either require or disable");
  }
  if (environment.NODE_ENV === "production" && sslMode === "disable") {
    throw new Error("TLS cannot be disabled in production");
  }

  return new PoolClass({
    connectionString,
    ssl: sslMode === "require" ? { rejectUnauthorized: true } : false,
    connectionTimeoutMillis: 5000,
  });
}

module.exports = { createPostgresPool };
