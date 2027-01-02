import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meta, metaEnv } from "@green/db";
import type { MetaLead } from "@green/domain";
import { buildApp } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { fakeLead, GRAPH_TOKEN, PAGE_ID, startGraph } from "../support/graph";

const SECRET = "segredo-artificial-do-app";
const VERIFY = "verificacao-artificial";
let graph: Awaited<ReturnType<typeof startGraph>>;
let t: TestApp;
let admin: Session;
let envVars: Record<string, string>;

beforeAll(async () => {
  graph = await startGraph();
  envVars = { META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: VERIFY, META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN, META_GRAPH_BASE_URL: graph.url };
  t = await createTestApp(envVars);
  admin = await t.admin();
});
afterAll(async () => {
  await t.close();
  await graph.close();
});

const env = () => metaEnv(envVars);
const sign = (body: string | Buffer) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
const event = (leadgenId: string, extra: Record<string, unknown> = {}) => ({
  object: "page",
  entry: [{ id: PAGE_ID, changes: [{ field: "leadgen", value: { leadgen_id: leadgenId, page_id: PAGE_ID, form_id: "55", created_time: 1780300800, ...extra } }] }],
});
const post = (body: string | Buffer, signature: string | null = sign(body), app = t.app) =>
  app.inject({
    method: "POST", url: "/green_meta_leads/webhook", payload: body,
    headers: { "content-type": "application/json", ...(signature ? { "x-hub-signature-256": signature } : {}) },
  });
const deliver = (leadgenId: string) => post(JSON.stringify(event(leadgenId)));
const queued = (leadgenId: string) => t.owner.one("select * from green.meta_webhook_events where leadgen_id=$1", [leadgenId]);
const count = async (sql: string, params: unknown[] = []) => (await t.owner.one(`select count(*) as n from ${sql}`, params))!.n as number;
/** O worker usa o papel restrito: os testes da fila passam por ele. */
const runWorker = () => meta.processBatch(t.workerDb, env(), 10);
const runSync = () => meta.processSyncQueue(t.workerDb, env());
const lastRun = async () => (await admin.get("/api/meta/overview")).body.last_run;
/** Pede pela API, como a tela, e executa com o papel do worker. */
const sync = async () => {
  expect((await admin.post("/api/meta/sync")).body).toMatchObject({ success: true, status: "queued" });
  await runSync();
  return lastRun();
};

describe("J11 · webhook", () => {
  it("verifica a assinatura do GET e devolve o challenge como texto", async () => {
    const get = (query: string) => t.app.inject({ method: "GET", url: `/green_meta_leads/webhook?${query}` });
    const ok = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=123abc`);
    expect([ok.statusCode, ok.body, ok.headers["content-type"]]).toEqual([200, "123abc", "text/plain; charset=UTF-8"]);
    expect((await get(`hub_mode=subscribe&hub_verify_token=${VERIFY}&hub_challenge=9`)).body).toBe("9");
    for (const query of ["hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1", `hub.mode=outro&hub.verify_token=${VERIFY}&hub.challenge=1`, `hub.mode=subscribe&hub.verify_token=${VERIFY}`, ""]) {
      expect((await get(query)).statusCode).toBe(403);
    }
  });

  it("responde 503 sem configuração", async () => {
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "x".repeat(32) });
    const app = await buildApp({ db: t.apiDb, config });
    expect((await app.inject({ method: "GET", url: "/green_meta_leads/webhook?hub.mode=subscribe" })).statusCode).toBe(503);
    expect((await post("{}", sign("{}"), app)).statusCode).toBe(503);
    await app.close();
    const noPage = await buildApp({ db: t.apiDb, config: { ...config, META_APP_SECRET: SECRET } });
    expect((await post(JSON.stringify(event("1")), undefined, noPage)).statusCode).toBe(503);
    await noPage.close();
  });

  it("valida os bytes originais, o limite de 2 MiB e o formato", async () => {
    const body = JSON.stringify(event("100"));
    expect((await post(body, null)).statusCode).toBe(403);
    expect((await post(body, sign(`${body} `))).statusCode).toBe(403);
    expect((await post(body, sign(body).replace("sha256=", "sha1="))).statusCode).toBe(403);
    expect((await post(body, sign(body).toUpperCase().replace("SHA256=", "sha256="))).statusCode).toBe(200);
    const spaced = `  ${JSON.stringify(event("101"), null, 4)}\n`;
    expect((await post(spaced)).body).toBe("EVENT_RECEIVED");

    const limit = Buffer.alloc(2_097_152, 0x20);
    expect((await post(limit)).statusCode).toBe(400);
    const tooBig = await post(Buffer.alloc(2_097_153, 0x20));
    expect([tooBig.statusCode, tooBig.body]).toEqual([413, "Payload too large"]);
    for (const invalid of ["nao-json", "[]", JSON.stringify({ object: "user", entry: [] }), JSON.stringify({ object: "page" })]) {
      expect((await post(invalid)).statusCode).toBe(400);
    }
  });

  it("ignora outra página, outro campo e IDs inválidos; reentrega não duplica", async () => {
    const before = await count("green.meta_webhook_events");
    for (const payload of [
      event("200", { page_id: "999" }),
      event("abc"),
      { object: "page", entry: [{ id: PAGE_ID, changes: [{ field: "feed", value: {} }] }] },
      { object: "page", entry: ["x", { id: PAGE_ID }] },
    ]) {
      expect((await post(JSON.stringify(payload))).body).toBe("EVENT_RECEIVED");
    }
    expect(await count("green.meta_webhook_events")).toBe(before);
    await deliver("300");
    await deliver("300");
    expect(await count("green.meta_webhook_events where leadgen_id='300'")).toBe(1);
    expect(await queued("300")).toMatchObject({ status: "pending", attempts: 0, form_id: "55", page_id: PAGE_ID });
    expect(graph.requests).toHaveLength(0); // nada de Graph na recepção
  });

  it("responde 500 quando não consegue guardar, para a Meta reenviar", async () => {
    await t.owner.query("revoke insert on green.meta_webhook_events from green_api");
    try {
      const response = await deliver("301");
      expect([response.statusCode, response.body]).toEqual([500, "Temporary webhook storage failure"]);
    } finally {
      await t.owner.query("grant insert on green.meta_webhook_events to green_api");
    }
  });
});

describe("J11 · fila e gravação no CRM", () => {
  beforeAll(async () => {
    await t.owner.query("delete from green.meta_webhook_events");
  });

  it("o worker restrito cria cliente, contato, oportunidade, histórico e registro bruto", async () => {
    graph.leads.set("1001", fakeLead("1001", { full_name: "Maria Sintética", phone_number: "(11) 98888-7777", email: "MARIA@example.test", cidade: "São Paulo", bairro: "Centro", quantas_vidas: "3" }, { ad_id: "ag:77" }));
    await deliver("1001");
    expect(await runWorker()).toEqual({ processed: 1, failed: 0 });
    expect(await queued("1001")).toMatchObject({ status: "completed", attempts: 1, last_error_code: null });

    const raw = (await t.owner.one("select * from green.meta_raw_leads where facebook_lead_id='1001'"))!;
    expect(raw).toMatchObject({ process_status: "created", phone_normalized: "5511988887777", email: "maria@example.test", region: "São Paulo - Centro", facebook_ad_id: "77", facebook_form_id: "55", facebook_page_id: PAGE_ID });
    expect(JSON.parse(raw.extra_fields)).toEqual({ quantas_vidas: "3" });
    const record = (await admin.get(`/api/leads/${raw.green_lead_id}`)).body;
    expect(record.lead).toMatchObject({ source_title: "Facebook Lead Ads", status_title: "Novo", temperature: "quente", owner_id: null, source_lead_id: "1001" });
    expect(record.lead.lead_code).toMatch(/^GREEN-\d{6}$/);
    expect(record.lead.notes).toBe("Origem: Facebook Lead Ads | Lead ID: 1001");
    expect(record.interactions.map((i: any) => i.subject)).toEqual(["Lead capturado via Facebook Lead Ads"]);
  });

  it("queda depois de gravar: a trava vence em 10 minutos e a reentrega não duplica", async () => {
    graph.leads.set("1002", fakeLead("1002", { nome: "Queda Sintética", telefone: "11 97777-0002" }));
    await deliver("1002");
    const claimed = (await meta.claimNext(t.workerDb))!;
    await meta.ingestWebhookLead(t.workerDb, env(), claimed); // gravou e "caiu" antes de concluir
    expect(await runWorker()).toEqual({ processed: 0, failed: 0 });
    await t.owner.query("update green.meta_webhook_events set locked_at=now() - interval '11 minutes' where leadgen_id='1002'");
    expect(await runWorker()).toEqual({ processed: 1, failed: 0 });
    expect(await queued("1002")).toMatchObject({ status: "completed", attempts: 2 });
    expect(await count("green.leads where source_lead_id='1002'")).toBe(1);
    // A reserva antiga não encerra nem reabre o evento.
    expect(await meta.failEvent(t.workerDb, claimed, new Error("tarde demais"))).toBe(0);
  });

  it("reservas simultâneas pegam eventos diferentes", async () => {
    await deliver("1100");
    await deliver("1101");
    const claims = await Promise.all([meta.claimNext(t.workerDb), meta.claimNext(t.workerDb), meta.claimNext(t.workerDb)]);
    expect(claims.filter(Boolean).map((c) => c!.leadgen_id).sort()).toEqual(["1100", "1101"]);
    await t.owner.query("delete from green.meta_webhook_events where leadgen_id in ('1100','1101')");
  });

  it("falhas esperam 60, 300… segundos e a oitava encerra, sem guardar a URL", async () => {
    graph.failures.set("1200", { status: 400, code: 190 });
    await deliver("1200");
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 8; attempt++) {
      await t.owner.query("update green.meta_webhook_events set available_at=now() where leadgen_id='1200'");
      expect(await runWorker()).toEqual({ processed: 0, failed: 1 });
      const row = (await t.owner.one("select extract(epoch from available_at - now())::float8 as wait from green.meta_webhook_events where leadgen_id='1200'"))!;
      waits.push(Math.round(row.wait / 10) * 10);
    }
    expect(waits).toEqual([60, 300, 900, 3600, 10800, 21600, 43200, 43200]);
    const failed = (await queued("1200"))!;
    expect(failed).toMatchObject({ status: "failed", attempts: 8, last_http_status: 400, last_error_code: "graph_api_code_190" });
    expect(JSON.stringify(failed)).not.toContain(GRAPH_TOKEN);
    expect(await runWorker()).toEqual({ processed: 0, failed: 0 });
  });

  it("entradas concorrentes criam um só lead e um só cliente", async () => {
    const lead = fakeLead("2001", { full_name: "Concorrente Sintético", phone_number: "11955550000" });
    const results = await Promise.all([meta.processLead(t.workerDb, lead, 0), meta.processLead(t.workerDb, lead, 0)]);
    expect(results.sort()).toEqual(["created", "duplicate"]);
    await Promise.all(["2002", "2003"].map((id) => meta.processLead(t.workerDb, fakeLead(id, { full_name: "Mesmo Telefone", phone_number: "11955551111" }), 0)));
    expect(await count("green.client_contacts where phone_normalized='5511955551111'")).toBe(1);
    expect(await count("green.leads where source_lead_id in ('2002','2003')")).toBe(2);
    expect(await count("green.leads where source_lead_id='2001'")).toBe(1);
  });

  it("D-019 · formulário não renomeia nem apaga dados de cliente existente", async () => {
    const leadId = (await admin.post("/api/leads", { name: "Empresa Já Cadastrada", client_type: "PJ", document_number: "11.222.333/0001-81", phone: "11944440000", email: "contato@empresa.test" })).body.id;
    await meta.processLead(t.workerDb, fakeLead("2100", { full_name: "Empresa Cadastrada", phone_number: "(11) 94444-0000" }), 0);
    const record = (await admin.get(`/api/leads/${leadId}`)).body;
    expect(record.lead).toMatchObject({ client_name: "Empresa Já Cadastrada" });
    expect(record.contacts[0]).toMatchObject({ email: "contato@empresa.test", phone_normalized: "5511944440000" });
    expect(await count("green.clients where name='Empresa Cadastrada'")).toBe(0);
    // G21: outro nome no mesmo telefone não é ligado ao cadastro da empresa.
    await meta.processLead(t.workerDb, fakeLead("2101", { full_name: "Pessoa do Formulário", phone_number: "(11) 94444-0000" }), 0);
    expect(await count("green.clients where name='Pessoa do Formulário'")).toBe(1);
    expect((await admin.get(`/api/leads/${leadId}`)).body.client.name).toBe("Empresa Já Cadastrada");
  });
});

describe("J11 · tela, sincronização e permissões", () => {
  it("lista sem o payload bruto e respeita as permissões", async () => {
    const list = (await admin.get("/api/meta/leads?search=maria")).body.data;
    expect(list).toMatchObject([{ full_name: "Maria Sintética", process_status: "created" }]);
    expect(list[0]).not.toHaveProperty("raw_payload");
    expect((await admin.get(`/api/meta/leads/${list[0].id}`)).body.data.lead_code).toMatch(/^GREEN-/);
    expect((await admin.get("/api/meta/overview")).body.summary.total).toBeGreaterThan(3);

    const staff = await t.login({ email: "equipe-meta@example.test", permissions: ["green_meta_leads_view"] });
    expect((await staff.get("/api/meta/leads")).status).toBe(200);
    expect((await staff.post("/api/meta/sync")).body.message).toBe("Você não tem permissão para sincronizar.");
    expect((await staff.post("/api/meta/reprocess", { id: list[0].id })).body.message).toBe("Você não tem permissão para reprocessar.");
    expect((await staff.get("/api/meta/settings")).status).toBe(403);
  });

  it("sincroniza os formulários com paginação e conta duplicados", async () => {
    await admin.post("/api/meta/settings", { green_meta_form_ids: "", green_meta_since_days: "" });
    expect(await sync()).toMatchObject({ status: "failed", message: expect.stringContaining("A Meta recusou o pedido.") });
    expect((await admin.get("/api/meta/settings")).body.since_days).toBe(90);

    graph.forms.set("55", ["3001", "3002", "3003"].map((id) => fakeLead(id, { full_name: `Sync ${id}`, email: `s${id}@example.test` }, { campaign_name: "Campanha Sintética" })));
    await admin.post("/api/meta/settings", { green_meta_form_ids: " 55 , ", green_meta_since_days: "7" });
    const settings = (await admin.get("/api/meta/settings")).body;
    expect(settings).toMatchObject({ form_ids: "55 ,", since_days: 7, token_configured: true, app_secret_configured: true });
    expect(JSON.stringify(settings)).not.toContain(GRAPH_TOKEN);
    expect(JSON.stringify(settings)).not.toContain(SECRET);

    expect(await sync()).toMatchObject({ status: "success", total: 3, processed: 3, message: "processed=3 created=3 updated=0 duplicate_updates=0 errors=0" });
    expect((await sync()).message).toContain("duplicate_updates=3");
    const overview = (await admin.get("/api/meta/overview")).body;
    expect(overview).toMatchObject({ summary: { duplicated: 3 }, last_run: { status: "success" }, campaigns: ["Campanha Sintética"] });
    const raw = (await t.owner.one("select green_lead_id from green.meta_raw_leads where facebook_lead_id='3001'"))!;
    // F01: quem sincroniza não vira responsável; a oportunidade espera a triagem, como no webhook.
    expect(await t.owner.one("select owner_id, team_id, created_by from green.leads where id=$1", [raw.green_lead_id])).toEqual({ owner_id: null, team_id: null, created_by: admin.id });
    // D-084: a Graph ignora "since"; o recorte vai em "filtering".
    const [filter] = JSON.parse(graph.requests.filter((u) => u.pathname.endsWith("/55/leads")).find((u) => u.searchParams.has("filtering"))!.searchParams.get("filtering")!);
    expect(filter).toMatchObject({ field: "time_created", operator: "GREATER_THAN" });
    const since = filter.value;
    expect(Math.round((Date.now() / 1000 - since) / 86400)).toBe(7);
  });

  it("G20 · dois pedidos viram um, e dois processadores não executam o mesmo", async () => {
    const first = (await admin.post("/api/meta/sync")).body;
    const again = (await admin.post("/api/meta/sync")).body;
    expect(again).toMatchObject({ message: "Já há uma sincronização em andamento.", run_id: first.run_id });
    const results = await Promise.all([runSync(), runSync()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await count("green.meta_sync_runs where status in ('queued','running') and (status='queued' or locked_at is not null)")).toBe(0);
  });

  it("G20 · processador que caiu: o pedido volta à fila e não duplica oportunidade", async () => {
    graph.forms.set("77", ["7001", "7002"].map((id) => fakeLead(id, { full_name: `Queda ${id}`, email: `q${id}@example.test` })));
    await admin.post("/api/meta/settings", { green_meta_form_ids: "77", green_meta_since_days: "7" });
    const { run_id } = (await admin.post("/api/meta/sync")).body;
    // O primeiro lead já tinha entrado quando o processo morreu, há mais tempo que o prazo da reserva.
    await meta.processLead(t.workerDb, graph.forms.get("77")![0] as MetaLead, admin.id);
    await t.owner.query("update green.meta_sync_runs set status='running', attempts=1, locked_at=now() - interval '1 hour' where id=$1", [run_id]);
    expect(await runSync()).toMatchObject({ id: run_id, status: "success", created: 1, duplicate_updates: 1 });
    expect(await count("green.leads where source_lead_id in ('7001','7002') and not deleted")).toBe(2);

    // Caindo sempre, para de tentar e diz o que houve.
    const stuck = (await admin.post("/api/meta/sync")).body.run_id;
    await t.owner.query("update green.meta_sync_runs set status='running', attempts=3, locked_at=now() - interval '1 hour' where id=$1", [stuck]);
    expect(await runSync()).toBeNull();
    expect(await lastRun()).toMatchObject({ id: stuck, status: "failed", message: "Sincronização interrompida várias vezes. Peça novamente." });
  });

  it("G20 · desligar o processador devolve o pedido sem gastar tentativa", async () => {
    const { run_id } = (await admin.post("/api/meta/sync")).body;
    expect(await meta.processSyncQueue(t.workerDb, env(), () => true)).toMatchObject({ id: run_id, status: "queued", processed: 0 });
    expect(await t.owner.one("select status, attempts, locked_at from green.meta_sync_runs where id=$1", [run_id])).toEqual({ status: "queued", attempts: 0, locked_at: null });
    expect(await runSync()).toMatchObject({ id: run_id, status: "success" });
  });

  it("G20 · webhook e sincronização do mesmo lead ao mesmo tempo criam uma oportunidade", async () => {
    const lead = fakeLead("8001", { full_name: "Simultâneo", phone_number: "11922220000" }, { form_id: "88" });
    graph.forms.set("88", [lead]);
    graph.leads.set("8001", lead);
    await admin.post("/api/meta/settings", { green_meta_form_ids: "88", green_meta_since_days: "7" });
    await t.owner.query("delete from green.meta_webhook_events");
    await deliver("8001");
    await admin.post("/api/meta/sync");
    const [queue, run] = await Promise.all([runWorker(), runSync()]);
    expect(queue).toEqual({ processed: 1, failed: 0 });
    expect(run).toMatchObject({ status: "success", errors: 0 });
    expect(await count("green.leads where source_lead_id='8001' and not deleted")).toBe(1);
    expect(await count("green.client_contacts where phone_normalized like '%11922220000' and not deleted")).toBe(1);
  });

  it("reprocessa um registro com erro", async () => {
    const id = await t.owner.insert("meta_raw_leads", { facebook_lead_id: "4001", process_status: "error", raw_payload: JSON.stringify(fakeLead("4001", { full_name: "Reprocessado" })) });
    expect((await admin.post("/api/meta/reprocess", { id })).body).toEqual({ success: true, message: "Lead reprocessado (created)." });
    expect((await admin.post("/api/meta/reprocess", { id: 999999 })).body.message).toBe("Lead bruto não encontrado.");
    expect((await admin.post("/api/meta/reprocess", {})).body.message).toBe("Lead inválido.");
  });

  it("D-084 · várias páginas: webhook e todos os formulários, cada um com o token da sua página", async () => {
    const [P1, P2] = ["780000000000011", "780000000000012"];
    const many = { ...envVars, META_PAGE_ID: `${P1}, ${P2}` };
    const manyEnv = metaEnv(many);
    graph.pages.set(P1, { token: "token-pagina-1", forms: [{ id: "611", name: "Saúde" }, { id: "612", name: "Vazio" }] });
    graph.pages.set(P2, { token: "token-pagina-2", forms: [{ id: "621", name: "Dental" }] });
    graph.forms.set("611", ["6101", "6102", "6103"].map((id) => fakeLead(id, { nome_completo: `Página 1 ${id}`, email: `p${id}@example.test` })));
    graph.forms.set("621", [fakeLead("6201", { nome_completo: "Página 2", email: "p6201@example.test" })]);
    const app = await buildApp({ db: t.apiDb, config: loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "x".repeat(32), ...many }) });
    try {
      // Webhook: as duas páginas entram na fila; uma terceira, não.
      await t.owner.query("delete from green.meta_webhook_events");
      for (const [id, page] of [["6301", P1], ["6302", P2], ["6303", "999"]] as const) {
        graph.leads.set(id, fakeLead(id, { nome_completo: `Aviso ${id}`, email: `a${id}@example.test` }));
        const payload = JSON.stringify({ object: "page", entry: [{ id: page, changes: [{ field: "leadgen", value: { leadgen_id: id, page_id: page } }] }] });
        expect((await post(payload, sign(payload), app)).statusCode).toBe(200);
      }
      graph.requests.length = 0;
      expect(await meta.processBatch(t.workerDb, manyEnv, 10)).toEqual({ processed: 2, failed: 0 });
      const tokenOf = (path: string) => graph.requests.find((u) => u.pathname === `/v27.0/${path}`)?.searchParams.get("access_token");
      expect([tokenOf("6301"), tokenOf("6302")]).toEqual(["token-pagina-1", "token-pagina-2"]);

      // Sem Form IDs: descobre todos; repetir não duplica.
      await admin.post("/api/meta/settings", { green_meta_form_ids: "", green_meta_since_days: "" });
      const run = async () => { await admin.post("/api/meta/sync"); return meta.processSyncQueue(t.workerDb, manyEnv); };
      expect(await run()).toMatchObject({ status: "success", created: 4, errors: 0 });
      expect(await run()).toMatchObject({ status: "success", created: 0, duplicate_updates: 4 });
      expect(await t.owner.one("select facebook_page_id, form_name from green.meta_raw_leads where facebook_lead_id='6201'")).toEqual({ facebook_page_id: P2, form_name: "Dental" });

      // Um formulário recusado não impede os demais, e a falha aparece.
      graph.forms.set("621", [fakeLead("6202", { nome_completo: "Depois da falha", email: "p6202@example.test" })]);
      graph.failures.set("611", { status: 403, code: 10 });
      expect(await run()).toMatchObject({ status: "partial", created: 1, errors: 1 });
      expect((await lastRun()).message).toContain("sem acesso: 1");

      // Com Form IDs, só os informados; um ID que não é de nenhuma página conta como falha.
      graph.failures.delete("611");
      await admin.post("/api/meta/settings", { green_meta_form_ids: "621,404404", green_meta_since_days: "" });
      expect(await run()).toMatchObject({ status: "partial", processed: 1, duplicate_updates: 1, errors: 1 });

      // Token da página recusado é esquecido e buscado de novo na próxima vez.
      graph.pages.get(P2)!.token = "token-pagina-2-novo";
      await admin.post("/api/meta/settings", { green_meta_form_ids: "", green_meta_since_days: "" });
      expect(await run()).toMatchObject({ status: "partial" });
      expect(await run()).toMatchObject({ status: "success" });
    } finally {
      await app.close();
      graph.pages.clear();
    }
  });

  it("D-085 · aviso novo é processado em segundos, sem esperar o intervalo do worker", async () => {
    await t.owner.query("delete from green.meta_webhook_events");
    const url = new URL(t.url);
    url.username = "worker_login";
    url.password = "worker";
    const child = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], {
      env: { ...process.env, ...envVars, DATABASE_URL: url.toString(), WORKER_INTERVAL_SECONDS: "600" },
      stdio: ["ignore", "pipe", "ignore"],
    });
    try {
      await new Promise<void>((resolve) => child.stdout.on("data", (d) => String(d).includes("Worker: iniciado.") && resolve()));
      await new Promise((resolve) => setTimeout(resolve, 1500)); // o primeiro ciclo termina com a fila vazia
      graph.leads.set("5100", fakeLead("5100", { full_name: "Lead na Hora", phone_number: "11933335100" }));
      await deliver("5100");
      await expect.poll(async () => (await queued("5100"))?.status, { timeout: 10_000, interval: 200 }).toBe("completed");
    } finally {
      child.kill();
      await new Promise((resolve) => (child.exitCode === null && child.signalCode === null ? child.once("exit", resolve) : resolve(null)));
    }
  }, 40_000);

  it("o processo do worker consome a fila e registra o heartbeat", async () => {
    await t.owner.query("delete from green.meta_webhook_events");
    graph.leads.set("5001", fakeLead("5001", { full_name: "Processo Worker", phone_number: "11933330000" }));
    await deliver("5001");
    graph.forms.set("99", [fakeLead("9901", { full_name: "Pedido pela Tela", email: "tela@example.test" })]);
    await admin.post("/api/meta/settings", { green_meta_form_ids: "99", green_meta_since_days: "7" });
    const { run_id } = (await admin.post("/api/meta/sync")).body;
    const url = new URL(t.url);
    url.username = "worker_login";
    url.password = "worker";
    const child = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], {
      env: { ...process.env, ...envVars, DATABASE_URL: url.toString(), WORKER_INTERVAL_SECONDS: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    try {
      await expect.poll(async () => (await queued("5001"))?.status, { timeout: 20_000, interval: 200 }).toBe("completed");
      await expect.poll(async () => (await admin.get("/api/meta/settings")).body.queue.worker?.processed, { timeout: 5_000 }).toBeGreaterThan(0);
      await expect.poll(async () => { const run = await lastRun(); return [run.id, run.status]; }, { timeout: 15_000 }).toEqual([run_id, "success"]);
    } finally {
      child.kill();
      await new Promise((resolve) => (child.exitCode === null && child.signalCode === null ? child.once("exit", resolve) : resolve(null)));
    }
    expect(output).toContain("Worker: iniciado.");
    expect(output).not.toContain(GRAPH_TOKEN);
    expect(output).not.toContain("Processo Worker");
    expect(output).not.toContain("Pedido pela Tela");
    expect(output).toContain(`sincronização ${run_id} success`);
  }, 40_000);
});
