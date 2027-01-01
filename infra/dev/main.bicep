targetScope = 'resourceGroup'

@description('Azure region for all regional resources. Defaults to the resource group region.')
param location string = resourceGroup().location

@description('Globally unique Linux Web App name.')
@minLength(2)
@maxLength(60)
param webAppName string

@description('Globally unique PostgreSQL server name. Use lowercase letters, numbers, and hyphens.')
@minLength(3)
@maxLength(63)
param postgresServerName string

@description('Globally unique Key Vault name (3-24 lowercase letters and numbers).')
@minLength(3)
@maxLength(24)
param keyVaultName string

@description('PostgreSQL administrator login for initial development setup.')
@minLength(1)
@maxLength(63)
param postgresAdminLogin string

@secure()
@description('Bootstrap-only PostgreSQL administrator password. Do not put it in source control or outputs.')
param postgresAdminPassword string

@description('Single developer IPv4 address in CIDR form allowed to reach the development Web App, for example 203.0.113.10/32.')
param developerIpCidr string

@description('PostgreSQL Flexible Server compute SKU; confirm availability and cost in the selected region before deployment.')
param postgresSkuName string = 'Standard_B1ms'

@description('Linux App Service plan SKU. Basic or higher is required for regional VNet integration.')
@allowed([
  'B1'
  'B2'
  'B3'
])
param appServicePlanSku string = 'B1'

@description('PostgreSQL major version.')
@allowed([
  '16'
  '17'
])
param postgresVersion string = '16'

var virtualNetworkName = 'hoscli-dev-vnet'
var privateDnsZoneName = 'hoscli-dev.private.postgres.database.azure.com'
var appServicePlanName = 'hoscli-dev-plan'
var logAnalyticsWorkspaceName = 'hoscli-dev-${uniqueString(resourceGroup().id)}'

resource virtualNetwork 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: virtualNetworkName
  location: location
  properties: {
    addressSpace: {
      addressPrefixes: [
        '10.42.0.0/16'
      ]
    }
  }
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource appIntegrationSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: virtualNetwork
  name: 'app-integration'
  properties: {
    addressPrefix: '10.42.0.0/26'
    serviceEndpoints: [
      {
        service: 'Microsoft.KeyVault'
      }
    ]
    delegations: [
      {
        name: 'app-service-delegation'
        properties: {
          serviceName: 'Microsoft.Web/serverFarms'
        }
      }
    ]
  }
}

resource postgresSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: virtualNetwork
  name: 'postgres-flexible-server'
  properties: {
    addressPrefix: '10.42.1.0/28'
    delegations: [
      {
        name: 'postgres-flexible-server-delegation'
        properties: {
          serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers'
        }
      }
    ]
  }
}

resource privateDnsZone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: privateDnsZoneName
  location: 'global'
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource privateDnsVnetLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: privateDnsZone
  name: '${virtualNetwork.name}-link'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: {
      id: virtualNetwork.id
    }
  }
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'AzureServices'
      defaultAction: 'Deny'
      ipRules: [
        {
          value: developerIpCidr
        }
      ]
      virtualNetworkRules: [
        {
          id: appIntegrationSubnet.id
          ignoreMissingVnetServiceEndpoint: false
        }
      ]
    }
  }
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource postgresAdminSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: keyVault
  name: 'postgres-bootstrap-admin-password'
  properties: {
    value: postgresAdminPassword
    attributes: {
      enabled: true
    }
  }
}

resource postgresServer 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: postgresServerName
  location: location
  sku: {
    name: postgresSkuName
    tier: 'Burstable'
  }
  properties: {
    version: postgresVersion
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    authConfig: {
      activeDirectoryAuth: 'Disabled'
      passwordAuth: 'Enabled'
    }
    network: {
      delegatedSubnetResourceId: postgresSubnet.id
      privateDnsZoneArmResourceId: privateDnsZone.id
      publicNetworkAccess: 'Disabled'
    }
    storage: {
      storageSizeGB: 32
      autoGrow: 'Disabled'
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
  }
  dependsOn: [
    privateDnsVnetLink
  ]
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource appDatabase 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgresServer
  name: 'hoscli_dev'
  properties: {
    charset: 'UTF8'
    collation: 'en_US.UTF8'
  }
}

resource logAnalyticsWorkspace 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logAnalyticsWorkspaceName
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
    features: {
      enableLogAccessUsingOnlyResourcePermissions: true
    }
  }
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource applicationInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${webAppName}-insights'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalyticsWorkspace.id
  }
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource appServicePlan 'Microsoft.Web/serverfarms@2024-11-01' = {
  name: appServicePlanName
  location: location
  kind: 'linux'
  sku: {
    name: appServicePlanSku
    tier: 'Basic'
    size: appServicePlanSku
    capacity: 1
  }
  properties: {
    reserved: true
  }
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource webApp 'Microsoft.Web/sites@2024-11-01' = {
  name: webAppName
  location: location
  kind: 'app,linux'
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: appServicePlan.id
    virtualNetworkSubnetId: appIntegrationSubnet.id
    httpsOnly: true
    publicNetworkAccess: 'Enabled'
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      healthCheckPath: '/healthz'
      alwaysOn: true
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      use32BitWorkerProcess: false
      ipSecurityRestrictions: [
        {
          name: 'single-developer-ip-only'
          description: 'Temporary development access from the explicitly configured developer IP.'
          ipAddress: developerIpCidr
          action: 'Allow'
          priority: 100
        }
      ]
      ipSecurityRestrictionsDefaultAction: 'Deny'
      scmIpSecurityRestrictionsUseMain: true
    }
  }
  tags: {
    environment: 'development'
    dataClass: 'synthetic-only'
  }
}

resource appKeyVaultSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, webApp.id, 'key-vault-secrets-user')
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      '4633458b-17de-408a-b874-0445c86b69e6'
    )
    principalId: webApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource webAppSettings 'Microsoft.Web/sites/config@2024-11-01' = {
  parent: webApp
  name: 'appsettings'
  properties: {
    WEBSITE_NODE_DEFAULT_VERSION: '~24'
    NODE_ENV: 'development'
    DATABASE_URL: '@Microsoft.KeyVault(VaultName=${keyVaultName};SecretName=postgres-app-database-url)'
    ADMIN_TOTP_ENCRYPTION_KEY: '@Microsoft.KeyVault(VaultName=${keyVaultName};SecretName=admin-totp-encryption-key)'
    HOSPITAL_TOTP_ENCRYPTION_KEY: '@Microsoft.KeyVault(VaultName=${keyVaultName};SecretName=hospital-totp-encryption-key)'
    APPLICATIONINSIGHTS_CONNECTION_STRING: applicationInsights.properties.ConnectionString
  }
  dependsOn: [
    appKeyVaultSecretsUser
  ]
}

output webAppUrl string = 'https://${webApp.properties.defaultHostName}'
output postgresHost string = postgresServer.properties.fullyQualifiedDomainName
output postgresDatabaseName string = appDatabase.name
