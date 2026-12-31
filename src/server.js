const telemetry = require("./telemetry").initializeTelemetry();

const { createAppHttpServer } = require("./web/create-app-http-server");
const { createClinicLoginRuntime } = require("./web/create-clinic-login-runtime");

const port = Number(process.env.PORT) || 8080;
const runtime = createClinicLoginRuntime();
const server = createAppHttpServer({
  clinicLoginHandler: runtime.clinicLoginHandler,
  hospitalLoginHandler: runtime.hospitalLoginHandler,
  hospitalReservationsHandler: runtime.hospitalReservationsHandler,
  hospitalPrintJobsHandler: runtime.hospitalPrintJobsHandler,
  hospitalReservationSlotsHandler: runtime.hospitalReservationSlotsHandler,
  clinicReservationSlotsHandler: runtime.clinicReservationSlotsHandler,
  passwordChangeHandler: runtime.passwordChangeHandler,
  adminLoginHandler: runtime.adminLoginHandler,
  clinicReservationsHandler: runtime.clinicReservationsHandler,
  clinicNotificationsHandler: runtime.clinicNotificationsHandler,
  adminCalendarClosuresHandler: runtime.adminCalendarClosuresHandler,
  readinessCheck: runtime.checkDatabase,
});

server.listen(port, "0.0.0.0");

function shutdown() {
  server.close(() => {
    runtime.close().finally(() => {
      Promise.resolve(telemetry?.shutdown()).catch(() => {}).finally(() => process.exit(0));
    });
  });
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
