/**
 * Processo independente que consome a fila do webhook da Meta: até 10 eventos por minuto,
 * como o queue_worker.php. Conecta com o papel restrito green_worker.
 * Logs trazem só contagens e códigos, nunca dados de lead, URL ou token.
 */
import { createDatabase, meta, metaEnv } from "@green/db";

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Worker: variável ${name} obrigatória.`);
    process.exit(1);
  }
  return value;
};

const interval = Math.max(1, Number(process.env.WORKER_INTERVAL_SECONDS) || 60) * 1000;
const env = metaEnv(process.env);
const db = createDatabase({
  connectionString: required("DATABASE_URL"),
  ssl: process.env.DATABASE_SSL === "true",
  timeZone: process.env.APP_TIMEZONE || "America/Sao_Paulo",
  max: Number(process.env.DATABASE_POOL_MAX) || 2,
});

let stopping = false;
let wake = () => {};
const stop = (reason: string) => {
  if (stopping) return;
  console.log(`Worker: encerrando (${reason}) após o evento em andamento.`);
  stopping = true;
  wake();
};
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));

if (!env.accessToken || !env.pageId) console.warn("Worker: META_PAGE_ACCESS_TOKEN/META_PAGE_ID ausentes; os eventos ficam na fila.");
await meta.heartbeat(db, 0, 0, true);
console.log("Worker: iniciado.");

while (!stopping) {
  const started = Date.now();
  try {
    const result = await meta.processBatch(db, env, 10, () => stopping);
    await meta.heartbeat(db, result.processed, result.failed);
    if (result.processed || result.failed) console.log(`Worker: ${result.processed} processado(s), ${result.failed} com falha.`);
  } catch {
    console.error("Green Meta Leads webhook worker failed (internal_error).");
  }
  if (stopping) break;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, interval - (Date.now() - started)));
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

await db.close();
console.log("Worker: encerrado.");
