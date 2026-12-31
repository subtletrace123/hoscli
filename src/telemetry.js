function initializeTelemetry({
  connectionString = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING,
  loadDistro = () => require("@microsoft/opentelemetry").useMicrosoftOpenTelemetry,
} = {}) {
  if (typeof connectionString !== "string" || connectionString.trim() === "") {
    return false;
  }

  const useMicrosoftOpenTelemetry = loadDistro();
  useMicrosoftOpenTelemetry({
    azureMonitor: {
      azureMonitorExporterOptions: { connectionString },
    },
    instrumentationOptions: {
      console: { enabled: true },
      http: { enabled: false },
      postgreSql: { enabled: false },
    },
  });
  return true;
}

module.exports = { initializeTelemetry };
