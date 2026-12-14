/** Regressão dos achados da auditoria técnica (docs/AUDITORIA.md). */
import { naParcela } from "../support/financeiro";
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, meta } from "@green/db";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { csv, HEADER, multipart, sheetRow } from "../support/sheets";

let t: TestApp;
let admin: Session;
let amil: number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  amil = (await admin.get("/api/lookups")).body.operators.find((o: any) => o.name === "AMIL").id;
});
afterAll(async () => t.close());

const newLead = async (name: string) => {
  const id = (await admin.post("/api/leads", { name })).body.id as number;
  const clientId = (await admin.get(`/api/leads/${id}`)).body.lead.client_id as number;
  return { id, clientId };
};

describe("A1 · sessão revogada não volta com token renovado (Supabase)", () => {
  const SECRET = "segredo-jwt-somente-para-testes-0123456789-abcdef";
  const BASE = "https://projeto.supabase.test";
  const subject = randomUUID();
  let supabase: TestApp;

  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (claims: Record<string, unknown>) => {
    const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ iss: `${BASE}/auth/v1`, aud: "authenticated", sub: subject, exp: now() + 3600, ...claims })}`;
    return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
  };
  const now = () => Math.floor(Date.now() / 1000);
  const me = async (claims: Record<string, unknown>) =>
    (await supabase.app.inject({ method: "GET", url: "/api/me", headers: { authorization: `Bearer ${token(claims)}` } })).statusCode;

  beforeAll(async () => {
    supabase = await createTestApp({ AUTH_MODE: "supabase", SUPABASE_URL: BASE, SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste", SUPABASE_JWT_SECRET: SECRET });
    const id = await createUser(supabase.owner, { email: "nuvem@example.test", firstName: "Nuvem", authUserId: subject, isAdmin: true });
    expect(await me({ iat: now(), amr: [{ method: "password", timestamp: now() }] })).toBe(200);
    await supabase.owner.query("update green.profiles set sessions_revoked_at=now() - interval '1 minute' where id=$1", [id]);
  });
  afterAll(async () => supabase.close());

  it("vale a hora do login, não a da emissão do token", async () => {
    const old = now() - 3600;
    expect(await me({ iat: now(), amr: [{ method: "password", timestamp: old }] })).toBe(403);
    expect(await me({ iat: now(), amr: [{ method: "password", timestamp: old }, { method: "token_refresh", timestamp: now() }] })).toBe(403);
    // Login feito depois da revogação entra, inclusive quando confirmado por um segundo fator.
    expect(await me({ iat: now(), amr: [{ method: "password", timestamp: now() }] })).toBe(200);
    expect(await me({ iat: now(), amr: [{ method: "password", timestamp: old }, { method: "totp", timestamp: now() }] })).toBe(200);
  });

  it("sem amr, continua valendo o iat", async () => {
    expect(await me({ iat: now() - 3600 })).toBe(403);
    expect(await me({ iat: now() })).toBe(200);
  });
});

describe("A2 · fila da Meta", () => {
  const event = (leadgen: string, status: string, attempts: number) =>
    t.owner.query(
      `insert into green.meta_webhook_events (leadgen_id, page_id, status, attempts, locked_at, last_error_code)
       values ($1, '1', $2::varchar, $3, case when $2::varchar='processing' then now() - interval '11 minutes' end, 'graph_api_code_190')`,
      [leadgen, status, attempts],
    );
  const state = (leadgen: string) => t.owner.one("select status, attempts, locked_at, last_error_code from green.meta_webhook_events where leadgen_id=$1", [leadgen]);

  it("trava vencida respeita o limite de tentativas", async () => {
    await event("9001", "processing", meta.MAX_ATTEMPTS);
    await event("9002", "processing", 2);
    await meta.releaseStaleLocks(t.workerDb);
    expect(await state("9001")).toEqual({ status: "failed", attempts: 8, locked_at: null, last_error_code: "processing_timeout" });
    expect(await state("9002")).toEqual({ status: "pending", attempts: 2, locked_at: null, last_error_code: "graph_api_code_190" });
  });

  it("o administrador devolve à fila o que falhou em definitivo", async () => {
    const staff = await t.login({ email: "meta@example.test", permissions: ["green_meta_leads_view", "green_meta_leads_sync"] });
    expect((await staff.post("/api/meta/requeue")).status).toBe(403);
    expect((await admin.post("/api/meta/requeue")).body).toMatchObject({ success: true, message: "1 evento(s) devolvido(s) à fila." });
    expect(await state("9001")).toEqual({ status: "pending", attempts: 0, locked_at: null, last_error_code: null });
    expect((await admin.post("/api/meta/requeue")).body.message).toBe("0 evento(s) devolvido(s) à fila.");
    expect(Number((await t.owner.one("select count(*) as n from green.audit_logs where action='queue_requeued'"))!.n)).toBe(1);
  });
});

describe("A3 · contato principal único", () => {
  it("marcar outro como principal desmarca o anterior e a lista mostra o novo", async () => {
    const lead = await newLead("Contato Principal");
    const primaries = () => t.owner.query("select name from green.client_contacts where client_id=$1 and is_primary and not deleted", [lead.clientId]);
    await admin.post("/api/contacts", { client_id: lead.clientId, name: "Antigo", phone: "11911110000", is_primary: 1 });
    await admin.post("/api/contacts", { client_id: lead.clientId, name: "Novo", phone: "11922220000", is_primary: 1 });
    expect(await primaries()).toEqual([{ name: "Novo" }]);
    const listed = (await admin.get(`/api/leads?id=${lead.id}`)).body.data[0];
    expect(listed.phone_normalized).toBe("5511922220000");

    const contacts = (await admin.get(`/api/leads/${lead.id}`)).body.contacts;
    const old = contacts.find((c: any) => c.name === "Antigo");
    await admin.post("/api/contacts", { id: old.id, client_id: lead.clientId, name: "Antigo", phone: "11911110000", is_primary: 1 });
    expect(await primaries()).toEqual([{ name: "Antigo" }]);
  });
});

describe("A4 · a tarefa oferece todos os leads", () => {
  it("o lead mais antigo continua na lista depois de 500 novos", async () => {
    const oldest = await newLead("Lead Mais Antigo");
    await t.owner.query(
      `with c as (insert into green.clients (name) select 'Volume ' || n from generate_series(1, 501) n returning id)
       insert into green.leads (client_id) select id from c`,
    );
    // A carteira não vai inteira: os mais recentes, e qualquer outro pela busca.
    expect((await admin.get("/api/tasks/options")).body.leads).toHaveLength(30);
    const [found] = (await admin.get("/api/tasks/options?q=Mais Antigo")).body.leads;
    expect(found).toEqual({ id: oldest.id, label: expect.stringMatching(/^GREEN-\d{6} - Lead Mais Antigo$/) });
    // E a tarefa já ligada a ele chega com o rótulo, para a edição não desfazer o vínculo.
    const task = (await admin.post("/api/tasks", { title: "Ligar", lead_id: oldest.id })).body.id;
    expect((await admin.get(`/api/tasks/${task}`)).body.data.lead_label).toBe(found.label);
  });
});

describe("A5 · cotação de venda estornada pode gerar outra venda", () => {
  it("venda ativa bloqueia; estornada libera", async () => {
    const lead = await newLead("Estorno Cotacao");
    const quoteId = (await admin.post("/api/quotes", { lead_id: lead.id, operator_id: amil, plan_name: "Plano", monthly_value: "500" })).body.id;
    expect((await admin.post(`/api/quotes/${quoteId}/accept`)).status).toBe(200);
    const first = await admin.post(`/api/quotes/${quoteId}/convert`);
    expect(first.status).toBe(200);
    expect((await admin.post(`/api/quotes/${quoteId}/convert`)).status).toBe(409);
    await t.owner.query("update green.sales set status='Estornada' where quote_id=$1", [quoteId]);
    expect((await admin.post(`/api/quotes/${quoteId}/convert`)).status).toBe(200);
  });
});

describe("A6 · grades de comissão", () => {
  it("recusa vigência invertida e regra editada por outra versão", async () => {
    const gradeId = (await admin.post("/api/grades", { name: "Auditoria", partner_name: "P" })).body.id;
    const inverted = await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "Ruim", valid_from: "2026-02-01", valid_until: "2026-01-31" });
    expect([inverted.status, inverted.body.message]).toEqual([400, "A data final da vigência não pode ser anterior à inicial."]);
    const first = (await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "A", valid_from: "2026-01-01", valid_until: "2026-01-01" })).body.id;
    const second = (await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "B" })).body.id;
    const rule = { operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] };
    const ruleId = (await admin.post("/api/grade-rules", { ...rule, grade_version_id: first })).body.id;
    expect((await admin.post("/api/grade-rules", { ...rule, id: ruleId, grade_version_id: second })).status).toBe(404);
    expect((await t.owner.one("select grade_version_id as v from green.commission_rules where id=$1", [ruleId]))!.v).toBe(first);
  });
});

describe("A7 · a mesma baixa não entra duas vezes", () => {
  it("o segundo envio com o valor visto na tela é recusado", async () => {
    const lead = await newLead("Baixa Repetida");
    const gradeId = (await admin.post("/api/grades", { name: "Baixa", partner_name: "P" })).body.id;
    const versionId = (await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "V" })).body.id;
    await admin.post("/api/grade-rules", { grade_version_id: versionId, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] });
    const saleId = (await admin.post("/api/sales", { lead_id: lead.id, client_id: lead.clientId, sale_date: "2026-01-15", sale_value: "1000", operator_id: amil, commission_grade_id: gradeId })).body.id;
    const [part] = (await admin.get(`/api/commissions?sale_id=${saleId}`)).body.data;

    const seen = await naParcela(t.owner, part.id);
    const payment = { received_amount: "400", paid_at: "2026-02-10T10:00", version: seen.version };
    const results = await Promise.all([1, 2].map((n) => admin.post(`/api/commissions/${part.id}/payment`, { ...payment, operation_key: `${seen.operation_key}-${n}` })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.message).toContain("Esta parcela mudou: já constam R$ 400,00 recebidos");
    expect((await t.owner.one("select received_amount as v from green.commission_installments where id=$1", [part.id]))!.v).toBe("400.00");
    // Sem chave nem versão não há baixa: nenhum caminho soma às cegas (G34).
    expect((await admin.post(`/api/commissions/${part.id}/payment`, { received_amount: "100", paid_at: "2026-02-11T10:00" })).status).toBe(422);
  });
});

describe("A8 · importação aponta quando a venda já existe", () => {
  const upload = async (content: Buffer) => {
    const body = multipart("vendidos.csv", content);
    const response = await t.app.inject({ method: "POST", url: "/api/imports/preview", payload: body.payload, headers: { authorization: `Bearer ${admin.token}`, "content-type": body.contentType } });
    return response.json();
  };

  it("linha repetida e reenvio do arquivo aparecem como aviso e só confirmam com decisão (G35)", async () => {
    const row = sheetRow({ client: "Cliente Reenviado", saleDate: "10/02/2026", operator: "amil", plan: "Plano Único", value: "900,00" });
    const file = csv([HEADER, row, row]);
    const first = await upload(file);
    expect(first.rows[0].warnings.join(" ")).not.toContain("Já existe");
    expect(first.rows[1].warnings).toContain("Linha igual à 2 deste arquivo");
    expect((await admin.post(`/api/imports/preview/${first.preview_id}/confirm`, { repeated: "skip" })).status).toBe(200);

    const again = await upload(file);
    expect(again.has_errors).toBe(false);
    expect(again.rows[0].warnings.join(" ")).toMatch(/Já existe a venda SALE-\d{4}-\d{6} deste cliente com a mesma data e valor/);
  });
});
