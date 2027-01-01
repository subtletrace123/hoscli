const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");

const bicepPath = "infra/dev/main.bicep";

test("Azure development Bicep keeps PostgreSQL private and app ingress restricted", async () => {
  const bicep = await readFile(bicepPath, "utf8");

  assert.match(bicep, /Microsoft\.DBforPostgreSQL\/flexibleServers@/);
  assert.match(bicep, /Microsoft\.KeyVault\/vaults@/);
  assert.match(bicep, /Microsoft\.KeyVault\/vaults\/secrets@/);
  assert.match(bicep, /publicNetworkAccess:\s*'Disabled'/);
  assert.match(bicep, /privateDnsZoneArmResourceId:\s*privateDnsZone\.id/);
  assert.match(bicep, /Microsoft\.DBforPostgreSQL\/flexibleServers/);
  assert.match(bicep, /Microsoft\.Web\/sites@/);
  assert.match(bicep, /httpsOnly:\s*true/);
  assert.match(bicep, /minTlsVersion:\s*'1\.2'/);
  assert.match(bicep, /ftpsState:\s*'Disabled'/);
  assert.match(bicep, /ipSecurityRestrictionsDefaultAction:\s*'Deny'/);
  assert.match(bicep, /ipAddress:\s*developerIpCidr/);
  assert.match(bicep, /virtualNetworkSubnetId:\s*appIntegrationSubnet\.id/);
  assert.match(bicep, /healthCheckPath:\s*'\/healthz'/);
});

test("Azure development Bicep protects bootstrap credentials and runs supported Node.js", async () => {
  const bicep = await readFile(bicepPath, "utf8");

  assert.match(bicep, /@secure\(\)[\s\S]*?param postgresAdminPassword string/);
  assert.match(bicep, /NODE\|24-lts/);
  assert.match(bicep, /use32BitWorkerProcess:\s*false/);
  assert.doesNotMatch(bicep, /output\s+\w*(?:password|secret|connectionString)/i);
});

test("Azure development infrastructure provisions searchable logs with resource-scoped access", async () => {
  const bicep = await readFile(bicepPath, "utf8");

  assert.match(bicep, /Microsoft\.OperationalInsights\/workspaces@/);
  assert.match(bicep, /retentionInDays:\s*30/);
  assert.match(bicep, /enableLogAccessUsingOnlyResourcePermissions:\s*true/);
  assert.match(bicep, /Microsoft\.Insights\/components@/);
  assert.match(bicep, /WorkspaceResourceId:\s*logAnalyticsWorkspace\.id/);
  assert.match(bicep, /APPLICATIONINSIGHTS_CONNECTION_STRING:\s*applicationInsights\.properties\.ConnectionString/);
});

test("Azure Web App resolves its least-privilege database URL from Key Vault", async () => {
  const bicep = await readFile(bicepPath, "utf8");

  assert.match(bicep, /service:\s*'Microsoft\.KeyVault'/);
  assert.match(bicep, /virtualNetworkRules:[\s\S]*?appIntegrationSubnet\.id/);
  assert.match(bicep, /DATABASE_URL:\s*'@Microsoft\.KeyVault\(VaultName=\$\{keyVaultName\};SecretName=postgres-app-database-url\)'/);
  assert.match(bicep, /Microsoft\.Authorization\/roleAssignments@/);
  assert.match(bicep, /4633458b-17de-408a-b874-0445c86b69e6/);
  assert.match(bicep, /principalId:\s*webApp\.identity\.principalId/);
  assert.doesNotMatch(bicep, /param postgresAppDatabasePassword/);
});

test("Azure Web App resolves the TOTP encryption key from Key Vault instead of source code", async () => {
  const bicep = await readFile(bicepPath, "utf8");

  assert.match(bicep, /ADMIN_TOTP_ENCRYPTION_KEY:\s*'@Microsoft\.KeyVault\(VaultName=\$\{keyVaultName\};SecretName=admin-totp-encryption-key\)'/);
  assert.doesNotMatch(bicep, /ADMIN_TOTP_ENCRYPTION_KEY:\s*['"][A-Za-z0-9+/]{40,}/);
});

test("README links to the Azure development infrastructure guide", async () => {
  const readme = await readFile("README.md", "utf8");

  assert.match(readme, /\[Azure development infrastructure\]\(\.\/infra\/dev\/README\.md\)/);
});

test("Azure development guide documents log search, retention, and data minimization", async () => {
  const readme = await readFile("infra/dev/README.md", "utf8");

  assert.match(readme, /Application Insights/);
  assert.match(readme, /30日/);
  assert.match(readme, /患者情報/);
  assert.match(readme, /Log Analytics/);
  assert.match(readme, /\/readyz/);
  assert.match(readme, /\/healthz/);
  assert.match(readme, /1秒/);
});
