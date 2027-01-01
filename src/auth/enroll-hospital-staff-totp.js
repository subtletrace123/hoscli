const { isActiveAccount } = require("./is-active-account");
const { createTotpProvisioningUri, generateTotpSecret } = require("./totp");

function hospitalStaffAccountNotFound() {
  const error = new Error("Hospital staff account not found");
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
}

async function enrollHospitalStaffTotp(loginId, {
  accountRepository,
  credentialRepository,
  secretCipher,
  secretGenerator = generateTotpSecret,
  clock,
  issuer = "hoscli",
}) {
  const account = await accountRepository.findByLoginId(loginId);
  if (!account || account.role !== "hospital_staff" || !isActiveAccount(account)) {
    throw hospitalStaffAccountNotFound();
  }

  const secret = secretGenerator();
  await credentialRepository.enrollForAccount(account.id, secretCipher.encrypt(secret), clock.now());
  return {
    accountLoginId: account.loginId,
    provisioningUri: createTotpProvisioningUri(secret, account.loginId, issuer),
  };
}

module.exports = { enrollHospitalStaffTotp };
