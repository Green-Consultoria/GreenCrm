/**
 * Processo independente que consome a fila do webhook da Meta em lotes de até 10 eventos, poucos segundos depois
 * de cada aviso (D-085), e executa as sincronizações pedidas pela tela. Conecta com o papel restrito green_worker.
 * Logs trazem só contagens e códigos, nunca dados de lead, URL ou token.
 */
import { createDatabase, listMigrations, meta, metaEnv, pendingMigrations } from "@green/db";

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Worker: variável ${name} obrigatória.`);
    process.exit(1);
  }
  return value;
};

// O token da página só pode seguir para a Meta; o desvio existe para os testes.
if (process.env.NODE_ENV === "production" && process.env.META_GRAPH_BASE_URL?.trim()) {
  console.error("Worker: META_GRAPH_BASE_URL é somente para desenvolvimento e testes.");
  process.exit(1);
}

const interval = Math.max(1, Number(process.env.WORKER_INTERVAL_SECONDS) || 60) * 1000;
const env = metaEnv(process.env);
const db = createDatabase({
  connectionString: required("DATABASE_URL"),
  ssl: process.env.DATABASE_SSL === "true",
  timeZone: process.env.APP_TIMEZONE || "America/Sao_Paulo",
  max: Number(process.env.DATABASE_POOL_MAX) || 2,
  // O lote da fila pode demorar mais que um pedido de tela; ainda assim, nada fica preso para sempre.
  statementTimeoutMs: Number(process.env.DATABASE_STATEMENT_TIMEOUT_MS) || 120_000,
  lockTimeoutMs: Number(process.env.DATABASE_LOCK_TIMEOUT_MS) || 10_000,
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

if (!env.accessToken || !env.pageIds.length) console.warn("Worker: META_PAGE_ACCESS_TOKEN/META_PAGE_ID ausentes; os eventos ficam na fila.");
const migrations = await listMigrations();
await meta.heartbeat(db, 0, 0, true).catch(() => console.warn("Worker: ainda sem acesso à tabela de sinal."));
console.log("Worker: iniciado.");

while (!stopping) {
  const started = Date.now();
  let healthy = false;
  try {
    const pending = await pendingMigrations(db, migrations);
    if (pending.length) {
      console.warn(`Worker: banco desatualizado (${pending.length} migração(ões) pendente(s)); rode pnpm db:migrate. A fila aguarda.`);
    } else {
      const result = await meta.processBatch(db, env, 10, () => stopping);
      await meta.heartbeat(db, result.processed, result.failed);
      healthy = !!env.accessToken && env.pageIds.length > 0;
      if (result.processed || result.failed) console.log(`Worker: ${result.processed} processado(s), ${result.failed} com falha.`);
      const sync = await meta.processSyncQueue(db, env, () => stopping);
      if (sync) console.log(`Worker: sincronização ${sync.id} ${sync.status} (${sync.processed} lead(s), ${sync.errors} erro(s)).`);
    }
  } catch {
    console.error("Green Meta Leads webhook worker failed (internal_error).");
  }
  if (stopping) break;
  // Lead novo e sincronização pedida na tela não esperam o intervalo, que fica para o sinal de vida e as novas tentativas.
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      clearInterval(watch);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, interval - (Date.now() - started)));
    const watch = setInterval(() => void Promise.all([meta.syncPending(db), healthy && meta.eventsReady(db)]).then(([sync, events]) => (sync || events) && done()).catch(() => {}), 3000);
    wake = done;
  });
}

await db.close();
console.log("Worker: encerrado.");
