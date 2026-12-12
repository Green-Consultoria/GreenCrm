import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

export const freePort = () =>
  new Promise<number>((res, rej) => {
    const server = createServer();
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => res(port));
    });
  });

/** PostgreSQL real e descartável (binários do pacote embedded-postgres). */
export async function startCluster(options: { dir?: string; port?: number; persistent?: boolean } = {}) {
  const dir = resolve(options.dir ?? `.tmp/pg-${process.pid}`);
  const port = options.port ?? (await freePort());
  const { existsSync } = await import("node:fs");
  const initialised = existsSync(resolve(dir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: options.persistent ?? false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
    onError: () => {},
  });
  if (!initialised) await pg.initialise();
  await pg.start();
  return {
    pg,
    port,
    url: (database = "postgres", user = "postgres", password = "postgres") => `postgres://${user}:${password}@127.0.0.1:${port}/${database}`,
    async stop() {
      await pg.stop();
      if (!options.persistent) await rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}
