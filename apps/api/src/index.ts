import { createApp } from "./app.js";
import { config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { pool } from "./db/pool.js";
import { startWorker, stopWorker } from "./ingest/worker.js";

await migrate();
const server = createApp().listen(config.PORT, () => {
  console.log(`api listening on :${config.PORT}`);
});
startWorker();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopWorker();
    server.close(() => void pool.end().then(() => process.exit(0)));
  });
}
