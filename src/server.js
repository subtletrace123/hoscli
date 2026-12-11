const { createHealthHttpServer } = require("./web/create-health-http-server");

const port = Number(process.env.PORT) || 8080;
const server = createHealthHttpServer();

server.listen(port, "0.0.0.0");
