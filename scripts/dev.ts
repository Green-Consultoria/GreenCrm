/**
 * Ambiente local completo, sem Supabase: PostgreSQL embutido em .pgdata, migrações, seeds,
 * um administrador local, API na porta 3000 e Vite na 5173. Ctrl+C encerra tudo.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";
import { createServer } from "vite";
import { createDatabase, createUser, meta, metaEnv, migrate, seed } from "@green/db";
import { buildApp } from "../apps/api/src/app";
import { loadConfig } from "../apps/api/src/config";
import { startCluster } from "../tests/support/cluster";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const cluster = await startCluster({ dir: ".pgdata/dev", port: Number(process.env.GREEN_DEV_PG_PORT ?? 54329), persistent: true });
const admin = new pg.Client({ connectionString: cluster.url() });
await admin.connect();
if (!(await admin.query("select 1 from pg_database where datname='green'")).rowCount) await admin.query("create database green");
await migrate(cluster.url("green"));
if (!(await admin.query("select 1 from pg_roles where rolname='api_login'")).rowCount) {
  await admin.query("create role api_login login password 'api' in role green_api");
}
await admin.end();

const owner = createDatabase({ connectionString: cluster.url("green"), max: 2 });
await seed(owner);
const email = "admin@green.local";
let password: string | undefined;
if (!(await owner.one("select 1 from green.profiles where email=$1", [email]))) {
  password = process.env.GREEN_DEV_PASSWORD || randomBytes(9).toString("base64url");
  await createUser(owner, { email, firstName: "Administrador", isAdmin: true, password });
}
await owner.close();

// Chave do cofre local persistida junto do banco de desenvolvimento (fora do Git).
const keyFile = ".pgdata/vault.key";
if (!existsSync(keyFile)) writeFileSync(keyFile, `1:${randomBytes(32).toString("base64")}`, { mode: 0o600 });

const config = loadConfig({
  VAULT_KEYS: readFileSync(keyFile, "utf8").trim(),
  NODE_ENV: "development",
  DATABASE_URL: cluster.url("green", "api_login", "api"),
  AUTH_MODE: "local",
  LOCAL_AUTH_SECRET: randomBytes(48).toString("base64url"),
});
const db = createDatabase({ connectionString: config.DATABASE_URL, max: 8 });
const app = await buildApp({ db, config, logger: true });
await app.listen({ port: config.PORT, host: "127.0.0.1" });

// No ambiente local não há serviço de worker: as sincronizações pedidas pela tela rodam aqui mesmo.
let syncing = false;
const worker = setInterval(() => {
  if (syncing) return;
  syncing = true;
  meta.processSyncQueue(db, metaEnv(process.env)).catch(() => console.warn("Sincronização falhou.")).finally(() => (syncing = false));
}, 2000);

const vite = await createServer({ configFile: "apps/web/vite.config.ts", root: "apps/web" });
await vite.listen();
console.log(`\nGreen local: ${vite.resolvedUrls?.local[0] ?? "http://localhost:5173/"}`);
console.log(password ? `Acesso: ${email}  senha: ${password}  (mostrada só nesta primeira criação)` : `Acesso: ${email} (senha definida na primeira execução)`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(worker);
    await vite.close();
    await app.close();
    await db.close();
    await cluster.stop();
    process.exit(0);
  });
}
