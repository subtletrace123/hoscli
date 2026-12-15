const { isActiveAccount } = require("./is-active-account");
const { createTotpProvisioningUri, generateTotpSecret } = require("./totp");

function adminAccountNotFound() {
  const error = new Error("Admin account not found");
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
}

async function enrollAdminTotp(loginId, {
  accountRepository,
  credentialRepository,
  secretCipher,
  secretGenerator = generateTotpSecret,
  clock,
  issuer = "hoscli",
}) {
  const account = await accountRepository.findByLoginId(loginId);
  if (!account || account.role !== "admin" || !isActiveAccount(account)) throw adminAccountNotFound();

  const secret = secretGenerator();
  const encryptedSecret = secretCipher.encrypt(secret);
  await credentialRepository.enrollForAccount(account.id, encryptedSecret, clock.now());

  return {
    accountLoginId: account.loginId,
    provisioningUri: createTotpProvisioningUri(secret, account.loginId, issuer),
  };
}

module.exports = { enrollAdminTotp };
