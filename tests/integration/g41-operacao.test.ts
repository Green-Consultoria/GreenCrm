/**
 * G41 · operação segura: limites de ritmo e de lote, banco lento ou fora do ar com resposta compreensível, Graph lenta
 * com timeout, logs sem dado de pessoa nem segredo, alteração sensível sempre registrada na auditoria e credenciais
 * separadas por processo (o worker funciona sem nenhum segredo da API). O desenho do acesso mínimo no banco está em
 * `g41-papeis-banco.test.ts`.
 */
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import net from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, meta, metaEnv } from "@green/db";
import { buildApp } from "../../apps/api/src/app";
import { databaseFailure } from "../../apps/api/src/database-errors";
import { loadConfig } from "../../apps/api/src/config";
import { createTestApp, PASSWORD, VAULT_KEY_1, type Session, type TestApp } from "../support/app";
import { GRAPH_TOKEN, PAGE_ID } from "../support/graph";

const SECRET = "segredo-artificial-do-app";
const VERIFY = "verificacao-artificial";
const LOCAL_SECRET = "segredo-local-somente-para-testes-0123456789";
const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
const change = (leadgenId: string) => ({ field: "leadgen", value: { leadgen_id: leadgenId, page_id: PAGE_ID, form_id: "55", created_time: 1780300800 } });
const payload = (ids: string[]) => JSON.stringify({ object: "page", entry: [{ id: PAGE_ID, changes: ids.map(change) }] });
const post = (app: TestApp["app"], body: string, headers: Record<string, string> = {}, remoteAddress?: string) =>
  app.inject({ method: "POST", url: "/green_meta_leads/webhook", payload: body, remoteAddress, headers: { "content-type": "application/json", "x-hub-signature-256": sign(body), ...headers } });

/** Servidor que imita uma Graph lenta (nunca responde) ou quebrada (devolve HTML). */
async function slowGraph() {
  const state = { mode: "hang" as "hang" | "html" };
  const sockets = new Set<net.Socket>();
  const server: Server = createServer((_request, response) => {
    if (state.mode === "hang") return;
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<html>Em manutenção</html>");
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  return {
    state,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}

/** Uma porta que ninguém escuta: conexão recusada na hora. */
async function closedPort() {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe("G41 · limites de requisição e de lote", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({
      API_RATE_LIMIT_PER_MINUTE: "5",
      HEAVY_RATE_LIMIT_PER_MINUTE: "2",
      WEBHOOK_RATE_LIMIT_PER_MINUTE: "3",
      META_APP_SECRET: SECRET,
      META_WEBHOOK_VERIFY_TOKEN: VERIFY,
      META_PAGE_ID: PAGE_ID,
      META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN,
    });
  });
  afterAll(async () => {
    await t.close();
  });
  const call = (session: Session, url: string, method: "GET" | "POST" = "GET") =>
    t.app.inject({ method, url, headers: { authorization: `Bearer ${session.token}` }, payload: method === "POST" ? {} : undefined });

  it("cada pessoa tem o próprio limite por minuto: passou, recebe 429 em português com o tempo de espera", async () => {
    const ana = await t.login({ email: "ana@example.test" });
    const bia = await t.login({ email: "bia@example.test" });
    for (let i = 0; i < 5; i++) expect((await call(ana, "/api/me")).statusCode).toBe(200);

    const blocked = await call(ana, "/api/me");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ success: false, message: expect.stringMatching(/^Muitas requisições em pouco tempo\. Aguarde \d+ s e tente de novo\.$/) });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(blocked.headers["retry-after"])).toBeLessThanOrEqual(60);
    // A outra pessoa não paga pelo excesso da primeira.
    expect((await call(bia, "/api/me")).statusCode).toBe(200);
  });

  it("exportar e importar têm um limite menor, compartilhado, sem consumir o das outras pessoas", async () => {
    const [exporter, importer, lister] = await Promise.all(["davi", "eva", "fabio"].map((name) => t.login({ email: `${name}@example.test`, isAdmin: true })));
    const exports = [];
    for (let i = 0; i < 3; i++) exports.push((await call(exporter!, "/api/leads/export")).statusCode);
    expect(exports).toEqual([200, 200, 429]);

    // A lista com `exportar=1` e a prévia da importação caem no mesmo limite.
    const mixed = [
      (await call(importer!, "/api/leads?exportar=1")).statusCode,
      (await call(importer!, "/api/imports/preview", "POST")).statusCode,
      (await call(importer!, "/api/leads?exportar=1")).statusCode,
    ];
    expect(mixed.slice(0, 2)).not.toContain(429);
    expect(mixed[2]).toBe(429);
    // Uma lista comum não é "pesada".
    expect((await call(lister!, "/api/leads")).statusCode).toBe(200);
    expect((await call(lister!, "/api/leads")).statusCode).toBe(200);
    expect((await call(lister!, "/api/leads")).statusCode).toBe(200);
  });

  it("o webhook e os endereços de saúde têm limite por endereço, e a Meta recebe resposta simples", async () => {
    const challenge = (remoteAddress: string) =>
      t.app.inject({ method: "GET", url: `/green_meta_leads/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=777`, remoteAddress });
    for (let i = 0; i < 3; i++) expect((await challenge("10.1.0.1")).statusCode).toBe(200);
    const blocked = await challenge("10.1.0.1");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body).toBe("Too many requests");
    expect((await challenge("10.1.0.2")).statusCode).toBe(200);

    // POST inválido também conta, antes de qualquer leitura do corpo.
    const attempts = [];
    for (let i = 0; i < 4; i++) attempts.push((await post(t.app, payload(["9"]), { "x-hub-signature-256": "sha256=errada" }, "10.1.0.3")).statusCode);
    expect(attempts[3]).toBe(429);
    expect(attempts.slice(0, 3)).not.toContain(429);

    const statuses = [];
    for (let i = 0; i < 121; i++) statuses.push((await t.app.inject({ method: "GET", url: "/health/worker", remoteAddress: "10.1.0.4" })).statusCode);
    expect(statuses.slice(0, 120)).not.toContain(429);
    expect(statuses[120]).toBe(429);
    expect((await t.app.inject({ method: "GET", url: "/health", remoteAddress: "10.1.0.5" })).statusCode).toBe(200);
  });
});

describe("G41 · lote do webhook", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN });
  });
  afterAll(async () => {
    await t.close();
  });

  it("uma entrega com milhares de eventos guarda o teto e responde 200, para a Meta não reenviar tudo", async () => {
    const ids = Array.from({ length: 1_050 }, (_, i) => String(5_000_000 + i));
    const res = await post(t.app, payload(ids));
    expect(res.statusCode).toBe(200);
    const stored = (await t.owner.one("select count(*)::int as n from green.meta_webhook_events"))!.n;
    expect(stored).toBe(1_000);
    // O que passou do teto é recuperado pelo botão "Sincronizar": nenhum evento duplicado, nenhum lead perdido para sempre.
    expect(await t.owner.one("select count(*)::int as n from green.meta_webhook_events where leadgen_id = '5001000'")).toEqual({ n: 0 });
  });
});

describe("G41 · banco lento, ocupado ou fora do ar", () => {
  let t: TestApp;
  let admin: Session;
  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.admin();
  });
  afterAll(async () => {
    await t.close();
  });

  const apiUrl = (port?: string) => {
    const url = new URL(t.url);
    url.username = "api_login";
    url.password = "api";
    if (port) url.port = port;
    return url.toString();
  };
  const appWith = async (database: ReturnType<typeof createDatabase>) => {
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: LOCAL_SECRET, VAULT_KEYS: `1:${VAULT_KEY_1}` });
    return buildApp({ db: database, config });
  };
  const request = (app: Awaited<ReturnType<typeof appWith>>, method: "GET" | "POST", url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${admin.token}` }, payload });
  /** Outra conexão segura a tabela das configurações, como uma migração ou um relatório pesado faria. */
  async function holdSettingsLock() {
    const client = await t.owner.pool.connect();
    await client.query("begin");
    await client.query("lock table green.settings in access exclusive mode");
    return async () => {
      await client.query("rollback");
      client.release();
    };
  }

  it("consulta que passa do limite é cancelada pelo banco e a pessoa recebe 503 dizendo o que fazer", async () => {
    const database = createDatabase({ connectionString: apiUrl(), max: 2, statementTimeoutMs: 700 });
    const app = await appWith(database);
    const release = await holdSettingsLock();
    try {
      const started = Date.now();
      const read = await request(app, "GET", "/api/settings/deadlines");
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(read.statusCode).toBe(503);
      expect(read.headers["retry-after"]).toBe("5");
      expect(read.json()).toEqual({ success: false, code: "database_timeout", message: expect.stringContaining("demorou mais que o limite") });
      // Em cadastro, a mensagem avisa que o resultado precisa ser conferido antes de repetir.
      const write = await request(app, "POST", "/api/meta/settings", { green_meta_form_ids: "1", green_meta_since_days: "9" });
      expect(write.statusCode).toBe(503);
      expect(write.json().message).toContain("confira na lista antes de repetir");
    } finally {
      await release();
    }
    // Soltou a trava: o mesmo processo volta a responder e nada foi gravado pela metade.
    expect((await request(app, "GET", "/api/settings/deadlines")).statusCode).toBe(200);
    expect(await t.owner.one("select 1 from green.settings where setting_name = 'green_meta_form_ids' and setting_value = '1'")).toBeNull();
    await app.close();
    await database.close();
  });

  it("trava de outra operação vira 'ocupado', sem esperar o limite da consulta", async () => {
    const database = createDatabase({ connectionString: apiUrl(), max: 2, statementTimeoutMs: 20_000, lockTimeoutMs: 400 });
    const app = await appWith(database);
    const release = await holdSettingsLock();
    try {
      const started = Date.now();
      const res = await request(app, "GET", "/api/settings/deadlines");
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: "database_busy", message: expect.stringContaining("Outra operação está usando estes dados") });
    } finally {
      await release();
    }
    await app.close();
    await database.close();
  });

  it("banco fora do ar: login, telas e saúde respondem 503 claros, sem endereço, usuário nem código do driver", async () => {
    const dead = await closedPort();
    const database = createDatabase({ connectionString: apiUrl(String(dead)), max: 1 });
    const app = await appWith(database);
    const responses = [
      await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "admin@example.test", password: PASSWORD } }),
      await request(app, "GET", "/api/leads"),
      await request(app, "POST", "/api/meta/settings", { green_meta_form_ids: "1" }),
    ];
    for (const res of responses) {
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ success: false, code: "database_unavailable", message: expect.stringContaining("banco de dados está indisponível") });
      expect(res.body).not.toMatch(/127\.0\.0\.1|ECONNREFUSED|api_login|postgres|password|\d{4,5}/i);
    }
    expect(responses[2]!.json().message).toContain("confira na lista antes de repetir");
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toEqual({ status: "unavailable" });
    await app.close();
    await database.close();
  });

  it("TLS recusado (servidor sem TLS, certificado não reconhecido): login e /me respondem 503 claro, não 500", async () => {
    // Como no Railway com o pool do Supabase e sem DATABASE_CA: a conexão cai no aperto de mão, não numa consulta.
    const database = createDatabase({ connectionString: apiUrl(), ssl: true, max: 1 });
    const app = await appWith(database);
    const responses = [
      await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "admin@example.test", password: PASSWORD } }),
      await request(app, "GET", "/api/me"),
    ];
    for (const res of responses) {
      expect(res.statusCode, res.body).toBe(503);
      expect(res.json()).toEqual({ success: false, code: "database_unavailable", message: expect.stringContaining("banco de dados está indisponível") });
      expect(res.body).not.toMatch(/SSL|TLS|certificate|127\.0\.0\.1|api_login|postgres/i);
    }
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toEqual({ status: "unavailable" });
    await app.close();
    await database.close();
  });

  it("só falha de tempo, trava e conexão vira 503: erro de consulta ou de programa segue como 500 genérico", () => {
    const pg = (code: string, message = "x") => Object.assign(new Error(message), { code });
    expect(databaseFailure(pg("57014", "canceling statement due to statement timeout"), false)?.code).toBe("database_timeout");
    expect(databaseFailure(pg("55P03"), false)?.code).toBe("database_busy");
    for (const error of [pg("ECONNREFUSED"), pg("ECONNRESET"), pg("57P01"), pg("08006"), pg("53300"), new Error("Connection terminated unexpectedly"), new Error("timeout exceeded when trying to connect"), Object.assign(new AggregateError([pg("ECONNREFUSED")]), { code: "" })]) {
      expect(databaseFailure(error, false)?.code, String(error.message)).toBe("database_unavailable");
    }
    // Rede sem rota (conexão direta do Supabase só em IPv6 vista de um provedor IPv4) e certificado do banco não
    // reconhecido (DATABASE_CA ausente): é o banco inalcançável, não erro de programa.
    for (const code of ["ENETUNREACH", "EHOSTUNREACH", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID"]) {
      expect(databaseFailure(pg(code, "x"), false)?.code, code).toBe("database_unavailable");
    }
    expect(databaseFailure(Object.assign(new AggregateError([pg("ENETUNREACH"), pg("ENETUNREACH")]), { code: "" }), false)?.code).toBe("database_unavailable");
    expect(databaseFailure(new Error("The server does not support SSL connections"), false)?.code).toBe("database_unavailable");
    expect(databaseFailure(pg("42601", "syntax error"), true)).toBeNull();
    expect(databaseFailure(pg("23505"), true)).toBeNull();
    expect(databaseFailure(new TypeError("undefined is not a function"), true)).toBeNull();
    expect(databaseFailure(null, true)).toBeNull();
    // A mensagem de quem altera dados pede conferência antes de repetir; a de leitura, não.
    expect(databaseFailure(pg("57014"), true)?.message).toContain("confira na lista antes de repetir");
    expect(databaseFailure(pg("57014"), false)?.message).not.toContain("confira");
  });
});

describe("G41 · Graph lenta, inalcançável ou quebrada", () => {
  let t: TestApp;
  let admin: Session;
  let graph: Awaited<ReturnType<typeof slowGraph>>;
  let envVars: Record<string, string>;
  beforeAll(async () => {
    graph = await slowGraph();
    envVars = {
      META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN,
      META_GRAPH_BASE_URL: graph.url, META_GRAPH_TIMEOUT_MS: "1000",
    };
    t = await createTestApp(envVars);
    admin = await t.admin();
  });
  afterAll(async () => {
    await t.close();
    await graph.close();
  });
  const env = (overrides: Record<string, string> = {}) => metaEnv({ ...envVars, ...overrides });

  it("o evento espera a Graph por no máximo o limite, volta para a fila com o código do motivo e sem guardar a URL", async () => {
    expect((await post(t.app, payload(["8100"]))).statusCode).toBe(200);
    const started = Date.now();
    expect(await meta.processBatch(t.workerDb, env(), 10)).toEqual({ processed: 0, failed: 1 });
    expect(Date.now() - started).toBeLessThan(6_000);
    const row = (await t.owner.one("select status, attempts, last_error_code, last_http_status from green.meta_webhook_events where leadgen_id = '8100'"))!;
    expect(row).toMatchObject({ status: "pending", attempts: 1, last_error_code: "graph_timeout", last_http_status: null });
    expect(JSON.stringify(await t.owner.query("select * from green.meta_webhook_events"))).not.toContain(GRAPH_TOKEN);
  });

  it("a sincronização manual termina como falha com mensagem que explica a demora, sem token nem endereço", async () => {
    await admin.post("/api/meta/settings", { green_meta_form_ids: "55", green_meta_since_days: "7" });
    expect((await admin.post("/api/meta/sync")).body).toMatchObject({ success: true, status: "queued" });
    const started = Date.now();
    await meta.processSyncQueue(t.workerDb, env());
    expect(Date.now() - started).toBeLessThan(6_000);
    const run = (await admin.get("/api/meta/overview")).body.last_run;
    expect(run).toMatchObject({ status: "failed", message: "A Meta demorou mais de 1 s para responder. Tente de novo mais tarde; o webhook continua recebendo os leads novos." });
    expect(JSON.stringify(run)).not.toContain(GRAPH_TOKEN);
    expect(JSON.stringify(run)).not.toContain(graph.url);
  });

  it("resposta que não é da Graph e servidor inalcançável têm código e mensagem próprios", async () => {
    graph.state.mode = "html";
    await t.owner.exec("update green.meta_webhook_events set available_at = now() where leadgen_id = '8100'");
    expect(await meta.processBatch(t.workerDb, env(), 10)).toEqual({ processed: 0, failed: 1 });
    expect((await t.owner.one("select last_error_code from green.meta_webhook_events where leadgen_id = '8100'"))!.last_error_code).toBe("graph_invalid_response");

    const down = `http://127.0.0.1:${await closedPort()}`;
    await t.owner.exec("update green.meta_webhook_events set available_at = now() where leadgen_id = '8100'");
    expect(await meta.processBatch(t.workerDb, env({ META_GRAPH_BASE_URL: down }), 10)).toEqual({ processed: 0, failed: 1 });
    expect((await t.owner.one("select last_error_code from green.meta_webhook_events where leadgen_id = '8100'"))!.last_error_code).toBe("graph_unreachable");

    expect((await admin.post("/api/meta/sync")).body).toMatchObject({ status: "queued" });
    await meta.processSyncQueue(t.workerDb, env({ META_GRAPH_BASE_URL: down }));
    const run = (await admin.get("/api/meta/overview")).body.last_run;
    expect(run.message).toBe("Não foi possível falar com a Meta agora. Tente de novo em instantes.");
    expect(JSON.stringify(run)).not.toContain(down);
  });
});

describe("G41 · logs sem dados de pessoa nem segredo", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN, API_RATE_LIMIT_PER_MINUTE: "12" });
  });
  afterAll(async () => {
    await t.close();
  });

  it("login, cadastro, busca, webhook, 429 e falha do banco deixam só método, rota, status e código", async () => {
    const lines: string[] = [];
    const config = loadConfig({
      NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: LOCAL_SECRET, VAULT_KEYS: `1:${VAULT_KEY_1}`, API_RATE_LIMIT_PER_MINUTE: "12",
      META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN,
    });
    const app = await buildApp({ db: t.apiDb, config, logger: true, logStream: { write: (line) => void lines.push(line) } });
    await t.login({ email: "logs@example.test", isAdmin: true });

    const wrong = await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "logs@example.test", password: "senha-errada-que-nao-vai-pro-log" } });
    expect(wrong.statusCode).toBe(401);
    const login = await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "logs@example.test", password: PASSWORD } });
    const token = login.json().token as string;
    const headers = { authorization: `Bearer ${token}` };

    const created = await app.inject({ method: "POST", url: "/api/leads", headers, payload: { name: "Pessoa Sigilosa de Log", phone: "11988887777", email: "sigilo.log@example.test", observation: "observação-privada-do-lead" } });
    expect(created.statusCode).toBeLessThan(300);
    await app.inject({ method: "GET", url: "/api/leads?busca=Sigilosa&telefone=11988887777", headers });
    const body = payload(["8200"]);
    await post(app, body);
    await post(app, body, { "x-hub-signature-256": "sha256=assinatura-invalida-que-nao-vai-pro-log" });
    let limited = 0;
    for (let i = 0; i < 20; i++) limited += (await app.inject({ method: "GET", url: "/api/me", headers })).statusCode === 429 ? 1 : 0;
    expect(limited).toBeGreaterThan(0);
    await app.inject({ method: "GET", url: "/api/leads", headers: { authorization: "Bearer token-invalido-que-nao-vai-pro-log" } });

    // Falha do banco com a API ligada a uma porta fechada: o log leva o código, e não o endereço nem o motivo do driver.
    const dead = await closedPort();
    const url = new URL(t.url);
    url.username = "api_login";
    url.password = "api";
    url.port = String(dead);
    const broken = createDatabase({ connectionString: url.toString(), max: 1 });
    const brokenApp = await buildApp({ db: broken, config, logger: true, logStream: { write: (line) => void lines.push(line) } });
    expect((await brokenApp.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "logs@example.test", password: PASSWORD } })).statusCode).toBe(503);
    await brokenApp.close();
    await broken.close();
    await app.close();

    const log = lines.join("");
    expect(log).toContain("/api/auth/local-login");
    expect(log).toContain("database_unavailable");
    for (const forbidden of [
      "senha-errada-que-nao-vai-pro-log", PASSWORD, token, "token-invalido-que-nao-vai-pro-log", GRAPH_TOKEN, SECRET, VERIFY, LOCAL_SECRET, VAULT_KEY_1,
      "assinatura-invalida-que-nao-vai-pro-log", sign(body), "Pessoa Sigilosa", "11988887777", "sigilo.log@example.test", "observação-privada", "Sigilosa",
      "authorization", "Bearer ", "127.0.0.1", "ECONNREFUSED", "api_login", "postgres://",
    ]) {
      expect(log, forbidden).not.toContain(forbidden);
    }
  });
});

describe("G41 · alterações sensíveis ficam registradas", () => {
  let t: TestApp;
  let admin: Session;
  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.admin();
  });
  afterAll(async () => {
    await t.close();
  });

  /** Linhas novas de auditoria depois de `fn`, na ordem em que foram gravadas. */
  async function audited(fn: () => Promise<unknown>) {
    const before = (await t.owner.one("select coalesce(max(id), 0)::int as id from green.audit_logs"))!.id;
    await fn();
    return t.owner.query<{ entity_type: string; entity_id: number; action: string; old_data: string | null; new_data: string | null; user_id: number }>(
      "select entity_type, entity_id, action, old_data, new_data, user_id from green.audit_logs where id > $1 order by id",
      [before],
    );
  }
  const actions = (rows: { entity_type: string; action: string }[]) => rows.map((row) => `${row.entity_type}:${row.action}`);

  it("pessoas, acessos, equipes e cargos: quem fez, o quê e sobre quem", async () => {
    let userId = 0;
    const created = await audited(async () => {
      userId = (await admin.post("/api/users", { first_name: "Nina", last_name: "Nova", email: "nina@example.test", password: "senha-que-nao-pode-aparecer-123", permissions: ["green_crm_view"] })).body.id;
    });
    expect(userId).toBeGreaterThan(0);
    expect(actions(created)).toEqual(expect.arrayContaining(["user:password_set"]));
    expect(created.every((row) => row.user_id === admin.id)).toBe(true);
    expect(JSON.stringify(created)).not.toContain("senha-que-nao-pode-aparecer-123");

    expect(actions(await audited(() => admin.post("/api/users", { id: userId, first_name: "Nina", last_name: "Nova", email: "nina@example.test", status: "active", permissions: ["green_crm_view", "green_crm_manage_leads"] })))).toContain("user:user_updated");
    expect(actions(await audited(() => admin.post(`/api/users/${userId}/revoke`)))).toEqual(["user:sessions_revoked"]);

    let exceptionId = 0;
    expect(actions(await audited(async () => {
      exceptionId = (await admin.post(`/api/users/${userId}/exceptions`, { kind: "permission", key: "green_crm_manage_leads", value: "1", reason: "Cobertura de férias" })).body.id;
    }))).toEqual(["user:access_exception_added"]);
    expect(actions(await audited(() => admin.post(`/api/exceptions/${exceptionId}/revoke`)))).toEqual(["user:access_exception_revoked"]);

    let teamId = 0;
    expect(actions(await audited(async () => {
      teamId = (await admin.post("/api/teams", { name: "Equipe Auditada" })).body.id;
    }))).toEqual(["team:team_created"]);
    let memberId = 0;
    expect(actions(await audited(async () => {
      memberId = (await admin.post(`/api/teams/${teamId}/members`, { profile_id: userId, is_manager: 0 })).body.id;
    }))).toEqual(["team:team_member_added"]);
    expect(actions(await audited(() => admin.post(`/api/team-members/${memberId}/end`)))).toEqual(["team:team_member_removed"]);

    let roleId = 0;
    expect(actions(await audited(async () => {
      roleId = (await admin.post("/api/roles", { name: "Cargo Auditado", permissions: ["green_crm_view"] })).body.id;
    }))).toEqual(["role:role_created"]);
    expect(actions(await audited(() => admin.del(`/api/roles/${roleId}`)))).toEqual(["role:role_deleted"]);
  });

  it("operadora, plano, etapa, anúncio e configuração da Meta: criação, mudança e remoção", async () => {
    let operatorId = 0;
    const operator = await audited(async () => {
      operatorId = (await admin.post("/api/settings/operators", { name: "Operadora Auditada", status: "Ativo" })).body.id;
    });
    expect(actions(operator)).toEqual(["operator:operator_created"]);
    expect(operator[0]).toMatchObject({ entity_id: operatorId, user_id: admin.id });
    const renamed = await audited(() => admin.post("/api/settings/operators", { id: operatorId, name: "Operadora Auditada", status: "Inativo" }));
    expect(actions(renamed)).toEqual(["operator:operator_updated"]);
    expect(JSON.parse(renamed[0]!.old_data!)).toMatchObject({ status: "Ativo" });
    expect(JSON.parse(renamed[0]!.new_data!)).toMatchObject({ status: "Inativo" });
    // Sem mudança, sem linha nova: o histórico mostra só o que mudou.
    expect(await audited(() => admin.post("/api/settings/operators", { id: operatorId, name: "Operadora Auditada", status: "Inativo" }))).toEqual([]);

    expect(actions(await audited(() => admin.post("/api/settings/plans", { name: "Plano Auditado", operator_id: operatorId, status: "Ativo" })))).toEqual(["plan:plan_created"]);
    let stageId = 0;
    expect(actions(await audited(async () => {
      stageId = (await admin.post("/api/settings/statuses", { title: "Etapa Auditada", sort: 90 })).body.id;
    }))).toEqual(["lead_status:lead_status_created"]);
    expect(actions(await audited(() => admin.post("/api/settings/statuses", { id: stageId, title: "Etapa Auditada 2", sort: 90 })))).toEqual(["lead_status:lead_status_updated"]);

    // Gasto declarado alimenta custo por lead e ROI.
    let campaignId = 0;
    const campaign = await audited(async () => {
      campaignId = (await admin.post("/api/ads/campaign", { name: "Campanha Auditada", external_id: "C-AUD", spend: "100,00" })).body.id;
    });
    expect(actions(campaign)).toEqual(["ad_campaign:ad_created"]);
    expect(JSON.parse(campaign[0]!.new_data!)).toMatchObject({ name: "Campanha Auditada", spend: "100.00" });
    const spend = await audited(() => admin.post("/api/ads/campaign", { id: campaignId, name: "Campanha Auditada", external_id: "C-AUD", spend: "250,00" }));
    expect(actions(spend)).toEqual(["ad_campaign:ad_updated"]);
    expect(JSON.parse(spend[0]!.old_data!)).toEqual({ spend: "100.00" });
    expect(JSON.parse(spend[0]!.new_data!)).toEqual({ spend: "250.00" });
    const removed = await audited(() => admin.del(`/api/ads/campaign/${campaignId}`));
    expect(actions(removed)).toEqual(["ad_campaign:ad_deleted"]);
    expect(removed[0]).toMatchObject({ entity_id: campaignId, user_id: admin.id });
    expect((await audited(() => admin.del(`/api/ads/campaign/${campaignId}`))).length).toBe(0);

    const meta = await audited(() => admin.post("/api/meta/settings", { green_meta_form_ids: "10,20", green_meta_since_days: "15" }));
    expect(actions(meta)).toEqual(["settings:meta_settings_saved"]);
    expect(JSON.parse(meta[0]!.new_data!)).toEqual({ form_ids: "10,20", since_days: 15 });
    expect(await audited(() => admin.post("/api/meta/settings", { green_meta_form_ids: "10,20", green_meta_since_days: "15" }))).toEqual([]);
  });

  it("cofre: criar, mostrar, copiar e remover ficam registrados sem a senha", async () => {
    let id = 0;
    const secret = "valor-secreto-que-fica-so-no-cofre";
    const rows = await audited(async () => {
      id = (await admin.post("/api/passwords", { title: "Acesso Auditado", password: secret, visibility_scope: "private" })).body.id;
      await admin.post(`/api/passwords/${id}/reveal`);
      await admin.post(`/api/passwords/${id}/copy`);
      await admin.del(`/api/passwords/${id}`);
    });
    expect(actions(rows)).toEqual(["password_vault:created", "password_vault:reveal", "password_vault:copy", "password_vault:deleted"]);
    expect(JSON.stringify(rows)).not.toContain(secret);
    expect(rows.every((row) => row.user_id === admin.id && row.entity_id === id)).toBe(true);
  });
});

describe("G41 · credenciais separadas por processo e pacote web", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN });
  });
  afterAll(async () => {
    await t.close();
  });

  it("o worker processa a fila só com a conexão restrita e o acesso à página, sem nenhum segredo da API", async () => {
    const { startGraph, fakeLead } = await import("../support/graph");
    const graph = await startGraph();
    graph.leads.set("8300", fakeLead("8300", { full_name: "Pessoa do Worker Mínimo", phone_number: "11977770000" }));
    try {
      expect((await post(t.app, payload(["8300"]))).statusCode).toBe(200);
      const url = new URL(t.url);
      url.username = "worker_login";
      url.password = "worker";
      // Só o que o worker usa. Nada de LOCAL_AUTH_SECRET, VAULT_KEYS, META_APP_SECRET, SUPABASE_*, nem a conexão do dono.
      const system = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(path|systemroot|windir|temp|tmp|home|userprofile|comspec|pathext)$/i.test(key)));
      const child = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], {
        env: { ...system, DATABASE_URL: url.toString(), WORKER_INTERVAL_SECONDS: "1", META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN, META_GRAPH_BASE_URL: graph.url } as NodeJS.ProcessEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      child.stdout.on("data", (d) => (output += d));
      child.stderr.on("data", (d) => (output += d));
      try {
        const deadline = Date.now() + 25_000;
        let done = 0;
        while (Date.now() < deadline && !done) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          done = (await t.owner.one("select count(*)::int as n from green.leads l join green.meta_raw_leads r on r.green_lead_id = l.id where r.facebook_lead_id = '8300'"))!.n;
        }
        expect(done, output).toBe(1);
      } finally {
        child.kill();
        await new Promise((resolve) => (child.exitCode === null && child.signalCode === null ? child.once("exit", resolve) : resolve(null)));
      }
      expect(output).not.toMatch(/Pessoa do Worker|11977770000|worker_login|access_token|postgres:\/\//);
    } finally {
      await graph.close();
    }
  });

  it("a configuração pública e o código do navegador não carregam segredo nem acesso às tabelas internas", async () => {
    const config = await t.app.inject({ method: "GET", url: "/api/config" });
    expect(Object.keys(config.json()).sort()).toEqual(["authMode", "supabaseKey", "supabaseUrl", "timeZone"]);
    for (const secret of [LOCAL_SECRET, SECRET, VERIFY, GRAPH_TOKEN, VAULT_KEY_1, t.url]) expect(config.body).not.toContain(secret);

    // Código-fonte do navegador: só variáveis VITE_ e nenhuma referência aos segredos do servidor.
    const root = join(__dirname, "..", "..", "apps", "web");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(tsx?|css|html|json)$/.test(entry)) files.push(path);
      }
    };
    walk(join(root, "src"));
    files.push(join(root, "index.html"), join(root, "vite.config.ts"));
    const forbidden = /LOCAL_AUTH_SECRET|VAULT_KEYS|META_APP_SECRET|META_PAGE_ACCESS_TOKEN|META_WEBHOOK_VERIFY_TOKEN|SUPABASE_JWT_SECRET|SERVICE_ROLE|service_role|DATABASE_URL|postgres:\/\//;
    expect(files.filter((file) => forbidden.test(readFileSync(file, "utf8"))).map((file) => file.slice(root.length))).toEqual([]);
    const env = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/import\.meta\.env\.([A-Z0-9_]+)/g)].map((match) => match[1]!));
    expect(env.filter((name) => !name.startsWith("VITE_") && !["DEV", "PROD", "MODE", "BASE_URL", "SSR"].includes(name))).toEqual([]);
  });
});
