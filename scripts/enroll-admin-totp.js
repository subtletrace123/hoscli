const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");
const { enrollAdminTotp } = require("../src/auth/enroll-admin-totp");
const { createSqlAccountRepository } = require("../src/data/create-sql-account-repository");
const { createSqlAdminTotpCredentialRepository } = require("../src/data/create-sql-admin-totp-credential-repository");
const { createPostgresPool } = require("../src/data/create-postgres-pool");

async function enrollAdminTotpForAccount({
  loginId,
  environment = process.env,
  createPool = (options) => createPostgresPool(options),
  secretGenerator,
  clock = { now: () => new Date() },
}) {
  const connectionString = environment.DATABASE_MIGRATION_URL;
  const encryptionKey = environment.ADMIN_TOTP_ENCRYPTION_KEY;
  if (
    typeof connectionString !== "string" || connectionString.trim() === "" ||
    typeof encryptionKey !== "string" || encryptionKey.trim() === "" ||
    encryptionKey.trimStart().startsWith("@Microsoft.KeyVault(")
  ) {
    throw new Error("DATABASE_MIGRATION_URL and ADMIN_TOTP_ENCRYPTION_KEY are required");
  }
  if (typeof loginId !== "string" || loginId.trim() === "") {
    throw new Error("An admin login ID is required");
  }

  const secretCipher = createTotpSecretCipher(encryptionKey);
  const pool = createPool({ connectionString, environment });
  try {
    return await enrollAdminTotp(loginId.trim(), {
      accountRepository: createSqlAccountRepository(pool),
      credentialRepository: createSqlAdminTotpCredentialRepository(pool),
      secretCipher,
      ...(secretGenerator ? { secretGenerator } : {}),
      clock,
    });
  } finally {
    await pool.end();
  }
}

async function main(argv = process.argv.slice(2), environment = process.env) {
  const [loginId, confirmation] = argv;
  if (!loginId || confirmation !== "--show-uri") {
    throw new Error("Usage: node scripts/enroll-admin-totp.js <admin-login-id> --show-uri");
  }
  const enrollment = await enrollAdminTotpForAccount({ loginId, environment });
  process.stdout.write(formatEnrollmentOutput(enrollment));
}

function formatEnrollmentOutput(enrollment) {
  const secret = new URL(enrollment.provisioningUri).searchParams.get("secret");
  if (!secret) throw new Error("Provisioning URI did not contain a TOTP secret");
  return `TOTP configured for ${enrollment.accountLoginId}. Treat these values as passwords and add them to an authenticator now:\nManual setup key (Base32): ${secret}\nProvisioning URI: ${enrollment.provisioningUri}\n`;
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Admin TOTP enrollment failed (${error.code ?? error.name}).\n`);
    process.exitCode = 1;
  });
}

module.exports = { enrollAdminTotpForAccount, formatEnrollmentOutput, main };
