/**
 * G40 · fila e resiliência: sinal do worker, idade da fila, falhas definitivas e latência viram alertas; com o worker
 * parado o web continua saudável e mesmo assim o alerta aparece; reativar o worker drena a fila sem duplicar lead.
 * O bloqueio com prazo, as tentativas e a deduplicação continuam cobertos por `j11-meta.test.ts`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queueHealth } from "@green/db";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { fakeLead, GRAPH_TOKEN, PAGE_ID, startGraph } from "../support/graph";

const SECRET = "segredo-artificial-do-app";
const VERIFY = "verificacao-artificial";
let graph: Awaited<ReturnType<typeof startGraph>>;
let t: TestApp;
let admin: Session;
let envVars: Record<string, string>;
const children: ChildProcess[] = [];

beforeAll(async () => {
  graph = await startGraph();
  envVars = { META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN, META_GRAPH_BASE_URL: graph.url };
  t = await createTestApp(envVars);
  admin = await t.admin();
});
afterAll(async () => {
  for (const child of children) child.kill();
  await t.close();
  await graph.close();
});

const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
const event = (leadgenId: string) => JSON.stringify({
  object: "page",
  entry: [{ id: PAGE_ID, changes: [{ field: "leadgen", value: { leadgen_id: leadgenId, page_id: PAGE_ID, form_id: "55", created_time: 1780300800 } }] }],
});
const deliver = (leadgenId: string) => {
  const body = event(leadgenId);
  return t.app.inject({ method: "POST", url: "/green_meta_leads/webhook", payload: body, headers: { "content-type": "application/json", "x-hub-signature-256": sign(body) } });
};
const health = (path = "/health/worker") => t.app.inject({ method: "GET", url: path });
const state = async (path = "/health/worker") => {
  const res = await health(path);
  return { status: res.statusCode, body: res.json() };
};
const count = async (sql: string) => (await t.owner.one(`select count(*)::int as n from ${sql}`))!.n as number;
const reset = async () => {
  await t.owner.exec("delete from green.meta_webhook_events");
  await t.owner.exec("delete from green.worker_heartbeats");
};
const beat = (secondsAgo: number) =>
  t.owner.exec(
    `insert into green.worker_heartbeats (worker_name, beat_at) values ('meta-leads', now() - make_interval(secs => $1))
     on conflict (worker_name) do update set beat_at=excluded.beat_at`,
    [secondsAgo],
  );
const codes = (body: any) => body.alerts.map((a: any) => a.code).sort();

/** O worker de verdade, com o papel restrito, como em produção. */
function startWorker() {
  const url = new URL(t.url);
  url.username = "worker_login";
  url.password = "worker";
  const child = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], {
    env: { ...process.env, ...envVars, DATABASE_URL: url.toString(), WORKER_INTERVAL_SECONDS: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = { text: "" };
  child.stdout.on("data", (d) => (output.text += d));
  child.stderr.on("data", (d) => (output.text += d));
  children.push(child);
  return {
    output,
    stop: async () => {
      child.kill();
      await new Promise((resolve) => (child.exitCode === null && child.signalCode === null ? child.once("exit", resolve) : resolve(null)));
    },
  };
}

describe("G40 · regras do alerta", () => {
  const base = {
    worker: { beat_at: "x", seconds_ago: 10 as number | null, started_at: "x", processed: 1, errors: 0 },
    events: { pending_ready: 0, scheduled_retry: 0, processing: 0, stuck_processing: 0, failed: 0, failed_24h: 0, completed_24h: 0, retried_24h: 0, oldest_ready_seconds: 0, oldest_scheduled_seconds: null },
    latency_seconds: { p50: null, p95: null, max: null },
    sync: { queued: 0, oldest_queued_seconds: 0 },
    thresholds: queueHealth.DEFAULT_THRESHOLDS,
  };
  const run = (change: (b: typeof base) => void) => {
    const copy = structuredClone(base);
    change(copy);
    const result = queueHealth.evaluate(copy);
    return [result.status, result.alerts.map((a) => a.code)];
  };

  it("tudo em dia: sem alerta", () => expect(run(() => {})).toEqual(["ok", []]));
  it("sem nenhum sinal: crítico, mesmo com a fila vazia", () => expect(run((b) => { b.worker.seconds_ago = null; })).toEqual(["critical", ["worker_never_started"]]));
  it("sinal antigo: parado; no limite ainda não", () => {
    expect(run((b) => { b.worker.seconds_ago = 181; })).toEqual(["critical", ["worker_stopped"]]);
    expect(run((b) => { b.worker.seconds_ago = 180; })).toEqual(["ok", []]);
  });
  it("worker vivo e evento pronto há muito tempo: fila atrasada; parado, o alerta é só o do worker", () => {
    expect(run((b) => { b.events.oldest_ready_seconds = 301; })).toEqual(["critical", ["queue_stale"]]);
    expect(run((b) => { b.worker.seconds_ago = 900; b.events.oldest_ready_seconds = 900; })).toEqual(["critical", ["worker_stopped"]]);
  });
  it("falha definitiva, processamento preso e pedido de sincronização esperando são avisos, não críticos", () => {
    expect(run((b) => { b.events.failed = 2; })).toEqual(["warning", ["failed_events"]]);
    expect(run((b) => { b.events.stuck_processing = 1; })).toEqual(["warning", ["stuck_processing"]]);
    expect(run((b) => { b.sync.queued = 1; b.sync.oldest_queued_seconds = 400; })).toEqual(["warning", ["sync_waiting"]]);
  });
  it("os limites vêm da configuração", () => {
    const strict = { ...base, thresholds: { workerStaleSeconds: 30, queueStaleSeconds: 60 }, worker: { ...base.worker, seconds_ago: 45 } };
    expect(queueHealth.evaluate(strict).alerts.map((a) => a.code)).toEqual(["worker_stopped"]);
  });
});

describe("G40 · medidas lidas do banco", () => {
  it("evento agendado para nova tentativa não é fila atrasada; o pronto há muito tempo é", async () => {
    await reset();
    await beat(5);
    await t.owner.exec(
      `insert into green.meta_webhook_events (leadgen_id, page_id, status, attempts, available_at, created_at)
       values ('7001', $1, 'pending', 3, now() + interval '2 hours', now() - interval '3 hours')`,
      [PAGE_ID],
    );
    let result = await queueHealth.queueHealth(t.owner);
    expect(result.events).toMatchObject({ pending_ready: 0, scheduled_retry: 1, oldest_ready_seconds: 0 });
    expect(result.events.oldest_scheduled_seconds).toBeGreaterThan(3 * 3600 - 60);
    expect(result.status).toBe("ok");

    await t.owner.exec(
      `insert into green.meta_webhook_events (leadgen_id, page_id, status, available_at) values ('7002', $1, 'pending', now() - interval '10 minutes')`,
      [PAGE_ID],
    );
    result = await queueHealth.queueHealth(t.owner);
    expect(result.events.pending_ready).toBe(1);
    expect(result.events.oldest_ready_seconds).toBeGreaterThanOrEqual(600);
    expect(result.alerts.map((a) => a.code)).toEqual(["queue_stale"]);
  });

  it("falhas definitivas, processamento preso, tentativas e latência (mediana e p95) saem dos registros", async () => {
    await reset();
    await beat(5);
    // Três concluídos em 10, 20 e 30 s: mediana 20, p95 29; um deles só na segunda tentativa.
    for (const [id, seconds, attempts] of [["8001", 10, 1], ["8002", 20, 2], ["8003", 30, 1]] as const) {
      await t.owner.exec(
        `insert into green.meta_webhook_events (leadgen_id, page_id, status, attempts, created_at, processed_at) values ($1, $2, 'completed', $3, now() - make_interval(secs => $4), now())`,
        [id, PAGE_ID, attempts, seconds],
      );
    }
    await t.owner.exec(`insert into green.meta_webhook_events (leadgen_id, page_id, status, attempts) values ('8004', $1, 'failed', 8)`, [PAGE_ID]);
    await t.owner.exec(`insert into green.meta_webhook_events (leadgen_id, page_id, status, attempts, locked_at) values ('8005', $1, 'processing', 1, now() - interval '30 minutes')`, [PAGE_ID]);
    const result = await queueHealth.queueHealth(t.owner);
    expect(result.events).toMatchObject({ failed: 1, failed_24h: 1, completed_24h: 3, retried_24h: 1, processing: 1, stuck_processing: 1 });
    expect(Math.round(result.latency_seconds.p50!)).toBe(20);
    expect(Math.round(result.latency_seconds.p95!)).toBe(29);
    expect(codes(result)).toEqual(["failed_events", "stuck_processing"]);
    expect(result.status).toBe("warning");
  });

  it("sem concluídos a latência é indisponível (nula), e não zero", async () => {
    await reset();
    const result = await queueHealth.queueHealth(t.owner);
    expect(result.latency_seconds).toEqual({ p50: null, p95: null, max: null });
  });
});

describe("G40 · worker parado e reativado, de ponta a ponta", () => {
  it("sem nenhum sinal o web continua saudável e o alerta do consumidor aparece, sem expor dados", async () => {
    await reset();
    expect(await state("/health")).toMatchObject({ status: 200, body: { status: "ok" } });
    const worker = await state();
    expect(worker.status).toBe(503);
    expect(worker.body.status).toBe("critical");
    expect(codes(worker.body)).toEqual(["worker_never_started"]);
    // Só estado, códigos e segundos: nada de contagem de registros, mensagem livre, nomes ou tokens.
    expect(Object.keys(worker.body).sort()).toEqual(["alerts", "oldest_ready_seconds", "status", "worker_seconds_ago"]);
    expect(JSON.stringify(worker.body)).not.toMatch(/lead|token|http|@/i);
    expect((await health("/health/worker")).headers["cache-control"]).toBe("no-store");
  });

  it("o worker liga: o alerta some, a fila é consumida e a latência passa a existir", async () => {
    await reset();
    graph.leads.set("9001", fakeLead("9001", { full_name: "Primeiro Evento", phone_number: "11933330001" }));
    await deliver("9001");
    const worker = startWorker();
    try {
      await expect.poll(async () => (await t.owner.one("select status from green.meta_webhook_events where leadgen_id='9001'"))?.status, { timeout: 25_000, interval: 250 }).toBe("completed");
      await expect.poll(async () => (await state()).status, { timeout: 5_000, interval: 250 }).toBe(200);
      expect((await state()).body).toMatchObject({ status: "ok", alerts: [] });
      const detail = await queueHealth.queueHealth(t.owner);
      expect(detail.events.completed_24h).toBe(1);
      expect(detail.latency_seconds.p50).not.toBeNull();
    } finally {
      await worker.stop();
    }
    expect(worker.output.text).not.toContain("Primeiro Evento");
    expect(worker.output.text).not.toContain(GRAPH_TOKEN);
  }, 40_000);

  it("parado o worker, o alerta vira crítico com o web de pé; os eventos esperam; reativado, drena sem duplicar", async () => {
    await reset();
    const leads = await count("green.meta_raw_leads");
    // O processo morreu há dez minutos: o último sinal ficou para trás.
    await beat(600);
    for (const id of ["9101", "9102", "9103"]) graph.leads.set(id, fakeLead(id, { full_name: `Parado ${id}`, phone_number: `119${"3".repeat(4)}${id}` }));
    // A Meta entrega o mesmo evento mais de uma vez: a fila guarda um só.
    for (const id of ["9101", "9102", "9102", "9103", "9101"]) expect((await deliver(id)).statusCode).toBe(200);
    expect(await count("green.meta_webhook_events")).toBe(3);

    expect(await state("/health")).toMatchObject({ status: 200, body: { status: "ok" } });
    const stopped = await state();
    expect(stopped.status).toBe(503);
    expect(codes(stopped.body)).toEqual(["worker_stopped"]);
    // Na tela da Meta (admin): mesmo alerta, com a mensagem em português.
    const overview = (await admin.get("/api/meta/overview")).body;
    expect(overview.queue_health.status).toBe("critical");
    expect(overview.queue_health.alerts[0].message).toContain("parado");
    expect(overview.queue_health.events.pending_ready).toBe(3);
    // Nada foi processado enquanto o worker esteve parado.
    expect(await count("green.meta_webhook_events where status='completed'")).toBe(0);
    expect(await count("green.meta_raw_leads")).toBe(leads);

    // Reativa: a fila é drenada, cada lead existe uma vez, e o alerta some.
    const worker = startWorker();
    try {
      await expect.poll(() => count("green.meta_webhook_events where status='completed'"), { timeout: 30_000, interval: 250 }).toBe(3);
      await expect.poll(async () => (await state()).status, { timeout: 5_000, interval: 250 }).toBe(200);
    } finally {
      await worker.stop();
    }
    expect(await count("green.meta_raw_leads")).toBe(leads + 3);
    expect(await count("green.leads l join green.clients c on c.id=l.client_id where c.name like 'Parado %'")).toBe(3);
    expect(await count("green.meta_webhook_events where attempts <> 1")).toBe(0);
    expect((await state()).body.alerts).toEqual([]);
  }, 60_000);

  it("worker vivo mas sem consumir: o web e o sinal estão bons, e ainda assim a fila atrasada é crítica", async () => {
    await reset();
    await beat(5);
    await t.owner.exec(`insert into green.meta_webhook_events (leadgen_id, page_id, status, available_at) values ('9201', $1, 'pending', now() - interval '20 minutes')`, [PAGE_ID]);
    expect(await state("/health")).toMatchObject({ status: 200 });
    const result = await state();
    expect(result.status).toBe(503);
    expect(codes(result.body)).toEqual(["queue_stale"]);
  });

  it("falha definitiva é aviso (200) com o motivo na tela; reenfileirar devolve o evento à fila", async () => {
    await reset();
    await beat(5);
    await t.owner.exec(`insert into green.meta_webhook_events (leadgen_id, page_id, status, attempts, last_error_code) values ('9301', $1, 'failed', 8, 'graph_error')`, [PAGE_ID]);
    const result = await state();
    expect(result).toMatchObject({ status: 200, body: { status: "warning" } });
    expect(codes(result.body)).toEqual(["failed_events"]);
    expect((await admin.get("/api/meta/settings")).body.queue_health.events.failed).toBe(1);
    expect((await admin.post("/api/meta/requeue")).body.message).toContain("1 evento");
    expect((await state()).body).toMatchObject({ status: "ok", alerts: [] });
  });

  it("o limite de parada vem da configuração do ambiente", async () => {
    await reset();
    await beat(90);
    expect((await state()).status).toBe(200);
    const strict = await createTestApp({ ...envVars, WORKER_STALE_SECONDS: "60" });
    try {
      await strict.owner.exec(
        `insert into green.worker_heartbeats (worker_name, beat_at) values ('meta-leads', now() - interval '90 seconds') on conflict (worker_name) do update set beat_at=excluded.beat_at`,
      );
      const res = await strict.app.inject({ method: "GET", url: "/health/worker" });
      expect([res.statusCode, codes(res.json())]).toEqual([503, ["worker_stopped"]]);
    } finally {
      await strict.close();
    }
  });
});
