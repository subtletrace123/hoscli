function initializeTelemetry({
  connectionString = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING,
  loadDistro = () => require("@microsoft/opentelemetry"),
} = {}) {
  if (typeof connectionString !== "string" || connectionString.trim() === "") {
    return null;
  }

  const distro = loadDistro();
  distro.useMicrosoftOpenTelemetry({
    azureMonitor: {
      azureMonitorExporterOptions: { connectionString },
    },
    instrumentationOptions: {
      console: { enabled: true },
      http: { enabled: false },
      postgreSql: { enabled: false },
    },
  });
  return {
    shutdown: () => distro.shutdownMicrosoftOpenTelemetry(),
  };
}

module.exports = { initializeTelemetry };
