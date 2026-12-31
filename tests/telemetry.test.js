const assert = require("node:assert/strict");
const test = require("node:test");

const { initializeTelemetry } = require("../src/telemetry");

test("Azure telemetry is skipped when no Application Insights connection string is configured", () => {
  let loaded = false;

  const initialized = initializeTelemetry({
    connectionString: "",
    loadDistro() {
      loaded = true;
      return { useMicrosoftOpenTelemetry() {} };
    },
  });

  assert.equal(initialized, null);
  assert.equal(loaded, false);
});

test("Azure telemetry exports safe console logs without collecting HTTP or database payloads", () => {
  let options;
  const connectionString = "InstrumentationKey=test-key;IngestionEndpoint=https://example.test/";

  const initialized = initializeTelemetry({
    connectionString,
    loadDistro() {
      return {
        useMicrosoftOpenTelemetry(distroOptions) {
          options = distroOptions;
        },
        async shutdownMicrosoftOpenTelemetry() {},
      };
    },
  });

  assert.equal(typeof initialized.shutdown, "function");
  assert.equal(options.azureMonitor.azureMonitorExporterOptions.connectionString, connectionString);
  assert.deepEqual(options.instrumentationOptions.console, { enabled: true });
  assert.deepEqual(options.instrumentationOptions.http, { enabled: false });
  assert.deepEqual(options.instrumentationOptions.postgreSql, { enabled: false });
});

test("Azure telemetry shutdown flushes the distro after the application stops", async () => {
  let shutdownCount = 0;
  const telemetry = initializeTelemetry({
    connectionString: "InstrumentationKey=test-key;IngestionEndpoint=https://example.test/",
    loadDistro() {
      return {
        useMicrosoftOpenTelemetry() {},
        async shutdownMicrosoftOpenTelemetry() {
          shutdownCount += 1;
        },
      };
    },
  });

  await telemetry.shutdown();

  assert.equal(shutdownCount, 1);
});

