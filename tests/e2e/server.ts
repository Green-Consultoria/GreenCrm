/** Servidor descartável dos testes de navegador: banco novo, seeds, usuários sintéticos e o build real. */
import { resolve } from "node:path";
import pg from "pg";
import { createDatabase, createUser, meta, metaEnv, migrate, seed } from "@green/db";
import { buildApp } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { startCluster } from "../support/cluster";
import { fakeLead, GRAPH_TOKEN, PAGE_ID, startGraph } from "../support/graph";
import { logRoute } from "../support/route-log";
import { E2E } from "./env";

const cluster = await startCluster({ dir: `.tmp/pg-e2e-${process.pid}`, port: E2E.pgPort });
const admin = new pg.Client({ connectionString: cluster.url() });
await admin.connect();
await admin.query(`create database ${E2E.database}`);
await migrate(cluster.url(E2E.database));
await admin.query("create role api_login login password 'api' in role green_api");
await admin.end();

const owner = createDatabase({ connectionString: cluster.url(E2E.database), max: 2 });
await seed(owner);
for (const user of E2E.users) await createUser(owner, { ...user, password: E2E.password });
await owner.close();

const graph = await startGraph();
for (const [project, meta] of Object.entries(E2E.meta)) {
  graph.forms.set(meta.form, meta.leads.map((id, i) => fakeLead(
    id,
    { full_name: `Anuncio ${i + 1} ${project}`, phone_number: meta.phones[i]!, cidade: "Goiânia", vidas: "3" },
    { form_id: meta.form, form_name: `Formulário ${project}`, campaign_name: `Campanha Meta ${project}` },
  )));
}

for (const [project, meta] of Object.entries(E2E.fila)) {
  graph.forms.set(meta.form, meta.leads.map((id, i) => fakeLead(
    id,
    { full_name: `Fila ${["Manual", "Rodizio"][i]} ${project}`, phone_number: meta.phones[i]!, cidade: "Goiânia", vidas: "2" },
    { form_id: meta.form, form_name: `Fila ${project}`, campaign_name: `Campanha Fila ${project}` },
  )));
}

for (const [project, meta] of Object.entries(E2E.jornada)) {
  graph.forms.set(meta.form, [fakeLead(
    meta.lead,
    { full_name: `Triagem ${project}`, phone_number: meta.phone, cidade: "Goiânia", vidas: "2" },
    { form_id: meta.form, form_name: `Jornada ${project}`, campaign_name: `Campanha Jornada ${project}` },
  )]);
}

for (const [project, meta] of Object.entries(E2E.inventario)) {
  graph.forms.set(meta.form, [fakeLead(
    meta.lead,
    { full_name: `Inventario ${project}`, phone_number: meta.phone, cidade: "Goiânia", vidas: "1" },
    { form_id: meta.form, form_name: `Inventário ${project}`, campaign_name: `Campanha Inventário ${project}` },
  )]);
}

const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: cluster.url(E2E.database, "api_login", "api"),
  AUTH_MODE: "local",
  LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789",
  VAULT_KEYS: `1:${Buffer.alloc(32, 1).toString("base64")}`,
  META_APP_SECRET: "segredo-artificial-do-app",
  META_WEBHOOK_VERIFY_TOKEN: "verificacao-artificial",
  META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN,
  META_PAGE_ID: PAGE_ID,
  META_GRAPH_BASE_URL: graph.url,
});
const db = createDatabase({ connectionString: config.DATABASE_URL, max: 8 });
const app = await buildApp({ db, config, webRoot: resolve("dist/web") });
app.server.on("request", (request, response) => response.on("finish", () => logRoute(request.method!, request.url!, response.statusCode)));
await app.listen({ port: E2E.port, host: "127.0.0.1" });
// Faz o papel do worker para as sincronizações pedidas pela tela.
let syncing: Promise<unknown> | null = null;
const env = metaEnv(config as unknown as Record<string, string | undefined>);
const worker = setInterval(() => {
  syncing ??= meta.processSyncQueue(db, env).catch((error) => console.error("sync", error)).finally(() => (syncing = null));
}, 300);
console.log("E2E-READY");

// No Windows não há sinal de encerramento gracioso: o pai fecha a entrada padrão.
process.stdin.resume();
process.stdin.on("end", async () => {
  clearInterval(worker);
  await syncing;
  await app.close();
  await db.close();
  await graph.close();
  await cluster.stop();
  process.exit(0);
});
