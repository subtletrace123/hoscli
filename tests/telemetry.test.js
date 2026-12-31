const assert = require("node:assert/strict");
const test = require("node:test");

const { initializeTelemetry } = require("../src/telemetry");

test("Azure telemetry is skipped when no Application Insights connection string is configured", () => {
  let loaded = false;

  const initialized = initializeTelemetry({
    connectionString: "",
    loadDistro() {
      loaded = true;
      return () => {};
    },
  });

  assert.equal(initialized, false);
  assert.equal(loaded, false);
});

test("Azure telemetry exports safe console logs without collecting HTTP or database payloads", () => {
  let options;
  const connectionString = "InstrumentationKey=test-key;IngestionEndpoint=https://example.test/";

  const initialized = initializeTelemetry({
    connectionString,
    loadDistro() {
      return (distroOptions) => {
        options = distroOptions;
      };
    },
  });

  assert.equal(initialized, true);
  assert.equal(options.azureMonitor.azureMonitorExporterOptions.connectionString, connectionString);
  assert.deepEqual(options.instrumentationOptions.console, { enabled: true });
  assert.deepEqual(options.instrumentationOptions.http, { enabled: false });
  assert.deepEqual(options.instrumentationOptions.postgreSql, { enabled: false });
});

