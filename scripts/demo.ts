/**
 * Demonstração local com o cenário sintético de duas equipes: banco descartável, build real na porta 4180.
 * Não toca no banco de `pnpm dev` (.pgdata) e apaga tudo ao encerrar com Ctrl+C.
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import pg from "pg";
import { createDatabase, migrate, seed } from "@green/db";
import { buildApp } from "../apps/api/src/app";
import { loadConfig } from "../apps/api/src/config";
import { PESSOAS, seedScenario } from "../tests/support/cenario";
import { freePort, startCluster } from "../tests/support/cluster";

const PASSWORD = "demonstracao-green";
const port = Number(process.env.GREEN_DEMO_PORT ?? 4180);

execSync("npx vite build apps/web", { stdio: "inherit" });
const cluster = await startCluster({ dir: `.tmp/pg-demo-${process.pid}`, port: await freePort() });
const admin = new pg.Client({ connectionString: cluster.url() });
await admin.connect();
await admin.query("create database green_demo");
await migrate(cluster.url("green_demo"));
await admin.query("create role api_login login password 'api' in role green_api");
await admin.end();

const owner = createDatabase({ connectionString: cluster.url("green_demo"), max: 2 });
await seed(owner);
await seedScenario(owner, PASSWORD);
await owner.close();

const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: cluster.url("green_demo", "api_login", "api"),
  AUTH_MODE: "local",
  LOCAL_AUTH_SECRET: randomBytes(48).toString("base64url"),
  VAULT_KEYS: `1:${randomBytes(32).toString("base64")}`,
});
const db = createDatabase({ connectionString: config.DATABASE_URL, max: 8 });
const app = await buildApp({ db, config, webRoot: resolve("dist/web") });
await app.listen({ port, host: "127.0.0.1" });

console.log(`\nDemonstração em http://127.0.0.1:${port}  (dados sintéticos, apagados ao encerrar)`);
console.log(`Senha de todas as contas: ${PASSWORD}`);
for (const person of PESSOAS.filter((p) => p.status !== "inactive")) console.log(`  ${person.email.padEnd(24)} ${person.firstName} ${person.lastName ?? ""}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.close();
    await cluster.stop();
    process.exit(0);
  });
}
