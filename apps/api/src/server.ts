import { resolve } from "node:path";
import { createDatabase } from "@green/db";
import { buildApp } from "./app";
import { loadConfig } from "./config";

const config = loadConfig();
const db = createDatabase({
  connectionString: config.DATABASE_URL,
  ssl: config.DATABASE_SSL === "true",
  timeZone: config.APP_TIMEZONE,
  max: config.DATABASE_POOL_MAX,
  statementTimeoutMs: config.DATABASE_STATEMENT_TIMEOUT_MS,
  lockTimeoutMs: config.DATABASE_LOCK_TIMEOUT_MS,
});
const app = await buildApp({ db, config, webRoot: resolve(process.env.WEB_ROOT ?? "dist/web"), logger: true });

await app.listen({ port: config.PORT, host: config.HOST });

let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await app.close();
    await db.close();
    process.exit(0);
  });
}
