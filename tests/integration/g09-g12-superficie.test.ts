/** F02, F14, F16 e a conferência dos vínculos entre pai e filho (G09). */
import { naParcela } from "../support/financeiro";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD, createTestApp, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => t.close());

const ok = async (session: Session, url: string, data: unknown = {}) => {
  const res = await session.post(url, data);
  if (res.status !== 200) throw new Error(`${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

const lead = async (name: string, phone: string) => (await ok(who.ana!, "/api/leads", { name, phone })).id as number;
const quote = async (leadId: number) => (await ok(who.ana!, "/api/quotes", { lead_id: leadId, operator_id: s.operator, monthly_value: "500,00" })).id as number;
const sale = async (leadId: number, extra: Record<string, unknown> = {}) => {
  const record = (await who.ana!.get(`/api/leads/${leadId}`)).body;
  return { lead_id: leadId, client_id: record.lead.client_id, operator_id: s.operator, sale_value: "500,00", sale_date: "2026-02-10", ...extra };
};

describe("vínculos entre registros do mesmo dono", () => {
  it("cotação só liga à venda da própria oportunidade, e uma vez só", async () => {
    const first = await lead("Vínculo Um", "11 96000-0001");
    const second = await lead("Vínculo Dois", "11 96000-0002");
    const id = await quote(first);

    const foreign = await who.ana!.post("/api/sales", await sale(second, { quote_id: id }));
    expect([foreign.status, foreign.body.message]).toEqual([400, "Cotação inválida."]);

    await ok(who.ana!, `/api/quotes/${id}/accept`);
    const moved = await who.ana!.post("/api/quotes", { id, lead_id: second });
    expect([moved.status, moved.body.message]).toEqual([409, "Cotação aceita ou convertida em venda não muda de oportunidade."]);

    const converted = (await ok(who.ana!, `/api/quotes/${id}/convert`)).id as number;
    const twice = await who.ana!.post("/api/sales", await sale(first, { quote_id: id }));
    expect([twice.status, twice.body.message]).toEqual([409, "Esta cotação já foi convertida em outra venda."]);

    // Salvar a venda sem repetir os campos mantém o vínculo; com eles, como a tela faz, também.
    await ok(who.ana!, "/api/sales", await sale(first, { id: converted, contract_number: "C-1" }));
    await ok(who.ana!, "/api/sales", await sale(first, { id: converted, quote_id: id }));
    expect((await who.ana!.get(`/api/sales/${converted}`)).body.sale.quote_id).toBe(id);
  });
});

describe("F14: excluir oportunidade com tarefas, cotação e venda", () => {
  let id = 0;
  let quoteId = 0;
  let saleId = 0;
  let cancelled = 0;
  let detached = 0;
  const task = async (leadId: number, title: string) => (await ok(who.ana!, `/api/leads/${leadId}/tasks`, { title })).id as number;
  const taskRow = (taskId: number) => t.owner.one("select status, lead_id, client_id, responsible_id from green.tasks where id=$1", [taskId]);

  beforeAll(async () => {
    id = await lead("Arquivo Histórico", "11 96000-0003");
    quoteId = await quote(id);
    saleId = (await ok(who.ana!, "/api/sales", await sale(id, { fidelity_until: new Date(Date.now() + 40 * 86400_000).toISOString().slice(0, 10) }))).id;
    cancelled = await task(id, "Ligar de volta");
  });

  it("mostra o impacto e exige destino para as tarefas abertas", async () => {
    expect((await who.ana!.get(`/api/leads/${id}/archive`)).body).toMatchObject({ client_name: "Arquivo Histórico", open_tasks: 1, sales: 1, quotes: 1 });
    const res = await who.ana!.del(`/api/leads/${id}`);
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ require_tasks: true, open_tasks: 1 });
    expect((await who.ana!.del(`/api/leads/${id}?tarefas=apagar`)).status).toBe(422);
    expect((await who.ana!.get(`/api/leads/${id}`)).status).toBe(200);
  });

  it("cancela ou solta as tarefas, conforme a escolha", async () => {
    await ok(who.ana!, `/api/leads/${id}/lives`, { name: "Titular" });
    expect((await who.ana!.del(`/api/leads/${id}?tarefas=cancelar`)).status).toBe(200);
    expect(await taskRow(cancelled)).toMatchObject({ status: "cancelada", lead_id: id });

    const other = await lead("Arquivo Solto", "11 96000-0004");
    detached = await task(other, "Enviar documentos");
    const clientId = (await who.ana!.get(`/api/leads/${other}`)).body.lead.client_id;
    expect((await who.ana!.del(`/api/leads/${other}?tarefas=desvincular`)).status).toBe(200);
    expect(await taskRow(detached)).toEqual({ status: "aberta", lead_id: null, client_id: clientId, responsible_id: s.id.ana });
    expect((await who.ana!.get(`/api/tasks/${detached}`)).status).toBe(200);
  });

  it("a venda continua, segue nos reajustes e a ficha excluída não aceita mais nada", async () => {
    const record = (await who.ana!.get(`/api/sales/${saleId}`)).body;
    expect(record.lead).toMatchObject({ id, archived: true });
    expect((await who.ana!.get("/api/renewals")).body.data.map((r: any) => r.sale_id)).toContain(saleId);

    expect((await who.ana!.get(`/api/leads/${id}`)).status).toBe(404);
    for (const [url, data] of [
      [`/api/leads/${id}/interactions`, { subject: "Depois" }],
      [`/api/leads/${id}/tasks`, { title: "Depois" }],
      ["/api/leads", { id, name: "Volta" }],
    ] as const) expect([url, (await who.ana!.post(url, data)).status]).toEqual([url, 404]);

    for (const [url, data] of [
      [`/api/quotes/${quoteId}/send`, {}],
      [`/api/quotes/${quoteId}/accept`, {}],
      ["/api/quote-options", { quote_id: quoteId, monthly_value: "1,00" }],
    ] as const) {
      const res = await who.ana!.post(url, data);
      expect([url, res.status, res.body.message]).toEqual([url, 409, "A oportunidade desta cotação foi arquivada."]);
    }
  });

  it("o histórico abre a pedido, só para quem vê a auditoria e tem a oportunidade no alcance", async () => {
    expect((await who.ana!.get(`/api/leads/${id}?historico=1`)).status).toBe(404);
    const res = await who.lia!.get(`/api/leads/${id}?historico=1`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ archived: true, lives: [{ name: "Titular" }] });
    expect(res.body.audit.map((a: any) => a.action)).toContain("deleted");
  });
});

describe("F02: o vínculo com a ficha só sai para quem pode abrir", () => {
  it("usuário só da Meta vê que há vínculo, sem código nem número da ficha", async () => {
    const only = await t.login({ email: "somente-meta@example.test", permissions: ["green_meta_leads_view", "green_meta_leads_contacts"] });
    const [row] = (await only.get("/api/meta/leads")).body.data;
    expect(row).toMatchObject({ has_lead: true, green_lead_id: null, full_name: "Marina Meta" });
    expect((await only.get(`/api/meta/leads/${row.id}`)).body.data).toMatchObject({ green_lead_id: null, lead_code: null });
    expect((await who.admin!.get("/api/meta/leads")).body.data[0].green_lead_id).toBe(s.lead.meta);
  });
});

describe("F16: consultora sem financeiro não recebe comissões nem dados de terceiros", () => {
  const VALORES = ["913.57", "913,57"];
  const TERCEIROS = ["Oficina Lima", "Plano do Caio", "980000002", "Escola Horizonte", "Padaria Central"];

  it("em nenhuma resposta, leitura por leitura", async () => {
    const saleId = (await ok(who.ana!, "/api/sales", await sale(s.lead.souza!))).id as number;
    await ok(who.admin!, "/api/commissions/generate", { sale_id: saleId, schedule: [{ expected_amount: "913.57", due_month: 1, due_year: 2030 }] });
    const installment = (await t.owner.one("select id from green.commission_installments where sale_id=$1", [saleId]))!.id as number;
    // A baixa escreve o valor no histórico da oportunidade.
    await ok(who.admin!, `/api/commissions/${installment}/payment`, { received_amount: "913,57", paid_at: "2026-03-10", ...(await naParcela(t.owner, installment)) });

    const quoteId = await quote(s.lead.souza!);
    const urls = [
      "/api/me", "/api/lookups", "/api/leads", `/api/leads/${s.lead.souza}`, `/api/leads/${s.lead.souza}/form`, "/api/tasks", "/api/tasks/options",
      "/api/kanban", "/api/quotes", `/api/quotes/${quoteId}`, "/api/sales", `/api/sales/${saleId}`, `/api/sales/form?id=${saleId}`,
      `/api/sales/${saleId}/checklist`, "/api/sales/search-leads?q=", "/api/sales/search-clients?q=", "/api/dashboard", "/api/renewals", "/api/data-quality",
    ];
    for (const url of urls) {
      const res = await who.ana!.get(url);
      expect([url, res.status]).toEqual([url, 200]);
      const body = JSON.stringify(res.body);
      expect([url, [...VALORES, ...TERCEIROS].filter((mark) => body.includes(mark))]).toEqual([url, []]);
    }
    for (const url of ["/api/commissions", "/api/commissions/summary", `/api/commissions/${installment}`, `/api/sales/${saleId}/commissions`, "/api/leads/export", "/api/ads/roi"]) {
      expect([url, (await who.ana!.get(url)).status]).toEqual([url, 403]);
    }
    // O mesmo registro, para quem pode ver: a marca existe.
    expect(JSON.stringify((await who.admin!.get(`/api/leads/${s.lead.souza}`)).body)).toContain("913.57");
  });
});
