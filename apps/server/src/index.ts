import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { getSchemaVersion, openDatabase } from "./db/client.js";
import { EventBus } from "./events/bus.js";
import { createApp } from "./http/app.js";

const config = loadConfig();
const dbHandle = openDatabase(config.dbPath);
const eventBus = new EventBus();
const startedAtMs = Date.now();
const shutdownController = new AbortController();
const app = createApp({
  shutdownSignal: shutdownController.signal,
  db: dbHandle.db,
  sqlite: dbHandle.sqlite,
  config,
  eventBus,
  startedAtMs,
  startScheduler: true,
});

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  },
  (info) => {
    config.port = info.port;
    const schemaVersion = getSchemaVersion(dbHandle.sqlite);
    const startupLine = {
      event: "server.started",
      url: `http://${config.host}:${info.port}`,
      authMode: config.auth.mode,
      dbPath: config.dbPath,
      schemaVersion,
    };
    process.stdout.write(`${JSON.stringify(startupLine)}\n`);
  },
);

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  process.stdout.write(`${JSON.stringify({ event: "server.stopping", signal })}\n`);
  const serverClosed = new Promise<void>((resolve) => {
    server.close(() => resolve());
    shutdownController.abort();
  });
  void Promise.all([app.scheduler.stop(), serverClosed]).finally(() => {
    dbHandle.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
