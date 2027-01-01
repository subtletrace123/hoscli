const { createTotpSecretCipher } = require("../src/auth/create-totp-secret-cipher");
const { enrollHospitalStaffTotp } = require("../src/auth/enroll-hospital-staff-totp");
const { createSqlAccountRepository } = require("../src/data/create-sql-account-repository");
const { createSqlHospitalTotpCredentialRepository } = require("../src/data/create-sql-hospital-totp-credential-repository");
const { createPostgresPool } = require("../src/data/create-postgres-pool");

async function enrollHospitalStaffTotpForAccount({
  loginId,
  environment = process.env,
  createPool = (options) => createPostgresPool(options),
  secretGenerator,
  clock = { now: () => new Date() },
}) {
  const connectionString = environment.DATABASE_MIGRATION_URL;
  const encryptionKey = environment.HOSPITAL_TOTP_ENCRYPTION_KEY;
  if (
    typeof connectionString !== "string" || connectionString.trim() === "" ||
    typeof encryptionKey !== "string" || encryptionKey.trim() === "" ||
    encryptionKey.trimStart().startsWith("@Microsoft.KeyVault(")
  ) {
    throw new Error("DATABASE_MIGRATION_URL and HOSPITAL_TOTP_ENCRYPTION_KEY are required");
  }
  if (typeof loginId !== "string" || loginId.trim() === "") {
    throw new Error("A hospital staff login ID is required");
  }

  const secretCipher = createTotpSecretCipher(encryptionKey);
  const pool = createPool({ connectionString, environment });
  try {
    return await enrollHospitalStaffTotp(loginId.trim(), {
      accountRepository: createSqlAccountRepository(pool),
      credentialRepository: createSqlHospitalTotpCredentialRepository(pool),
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
    throw new Error("Usage: node scripts/enroll-hospital-staff-totp.js <hospital-login-id> --show-uri");
  }
  const enrollment = await enrollHospitalStaffTotpForAccount({ loginId, environment });
  process.stdout.write(formatEnrollmentOutput(enrollment));
}

function formatEnrollmentOutput(enrollment) {
  const secret = new URL(enrollment.provisioningUri).searchParams.get("secret");
  if (!secret) throw new Error("Provisioning URI did not contain a TOTP secret");
  return `TOTP configured for ${enrollment.accountLoginId}. Treat these values as passwords and add them to an authenticator now:\nManual setup key (Base32): ${secret}\nProvisioning URI: ${enrollment.provisioningUri}\n`;
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Hospital TOTP enrollment failed (${error.code ?? error.name}).\n`);
    process.exitCode = 1;
  });
}

module.exports = { enrollHospitalStaffTotpForAccount, formatEnrollmentOutput, main };
