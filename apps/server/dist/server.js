import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { startJobs } from "./jobs/worker.js";
import { initRealtime } from "./realtime/socket.js";
const app = await buildApp();
initRealtime(app);
startJobs(app);
try {
    await app.listen({ port: env.SERVER_PORT, host: "0.0.0.0" });
    console.log(`server listening on http://localhost:${env.SERVER_PORT}`);
}
catch (err) {
    app.log.error(err);
    process.exit(1);
}
//# sourceMappingURL=server.js.map