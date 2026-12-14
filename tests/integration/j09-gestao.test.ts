import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let amil: number;
let bradesco: number;
let renewalLead: number;
let plainLead: number;
let saleWithoutLead: number;
let soon: string;
let month: number;

const inDays = async (days: number) => (await t.owner.one("select (current_date + $1::int)::text as d", [days]))!.d as string;
const clientOf = async (leadId: number) => (await admin.get(`/api/leads/${leadId}`)).body.lead.client_id as number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  const operators = (await admin.get("/api/lookups")).body.operators;
  amil = operators.find((o: any) => o.name === "AMIL").id;
  bradesco = operators.find((o: any) => o.name === "BRADESCO").id;
  soon = await inDays(40);
  month = (Number((await inDays(0)).slice(5, 7)) % 12) + 1;

  renewalLead = (await admin.post("/api/leads", { name: "Carla Reajuste", phone: "(11) 98888-0001", renewal_month: month, current_paid_value: "900,00", current_operator_id: amil })).body.id;
  plainLead = (await admin.post("/api/leads", { name: "Bruno Sem Dados" })).body.id;
  const saleLead = (await admin.post("/api/leads", { name: "Davi Fidelidade" })).body.id;
  await admin.post("/api/sales", { lead_id: saleLead, client_id: await clientOf(saleLead), sale_date: "2026-01-10", sale_value: "1500,00", operator_id: bradesco, fidelity_until: soon });
  saleWithoutLead = (await t.owner.insert("sales", {
    client_id: (await t.owner.insert("clients", { name: "Elisa Avulsa", document_number: "123", document_type: "NAO_INFORMADO" })),
    operator_id: amil, sale_date: "2026-01-05", sale_value: "700.00", fidelity_until: soon, status: "Vendida",
  }));
});
afterAll(async () => t.close());

const renewals = async (query = ""): Promise<any[]> => (await admin.get(`/api/renewals?${query}`)).body.data;
const names = (rows: any[]) => rows.map((r) => r.client_name);

describe("J09 · reajustes", () => {
  it("lista por fidelidade e mês, incluindo venda sem lead, na ordem do legado", async () => {
    const rows = await renewals();
    expect(names(rows)).toEqual(["Davi Fidelidade", "Elisa Avulsa", "Carla Reajuste"]);
    // D-072: cada contrato tem a própria linha, e a interação automática da venda não conta como contato.
    expect(rows[0]).toMatchObject({ row_source: "sale", operator_name: "BRADESCO", proposed_value: "1500.00", fidelity_until: soon, no_future_task: 1, no_recent_contact: 1 });
    expect(rows[1]).toMatchObject({ row_source: "sale", lead_id: null, sale_id: saleWithoutLead, status_title: "Vendida", proposed_value: "700.00" });
    expect(rows[2]).toMatchObject({ renewal_month: month, current_paid_value: "900.00", phone_normalized: "5511988880001", fidelity_until: null });
  });

  it("filtros de mês, operadora, janela de fidelidade e período", async () => {
    expect(names(await renewals(`renewal_month=${month}`))).toEqual(["Carla Reajuste"]);
    expect(names(await renewals(`operator_id=${amil}`))).toEqual(["Elisa Avulsa", "Carla Reajuste"]);
    expect(names(await renewals("fidelity_days=30"))).toEqual(["Carla Reajuste"]);
    expect(names(await renewals("temperature=quente"))).toEqual([]);
    expect(names(await renewals(`date_from=${soon}&date_to=${soon}`))).toEqual(expect.arrayContaining(["Davi Fidelidade", "Elisa Avulsa"]));
  });

  it("J04 · o follow-up criado vira tarefa às 09:00 e tira o lead do filtro sem tarefa", async () => {
    const invalid = await admin.post("/api/renewals/followup", { lead_id: renewalLead, due_at: "" });
    expect(invalid.body.message).toBe("Informe o lead e a data do follow-up.");
    expect((await admin.post("/api/renewals/followup", { lead_id: 999999, due_at: soon })).body.message).toBe("Lead inválido.");

    const [y, m, d] = (await inDays(7)).split("-");
    const created = await admin.post("/api/renewals/followup", { lead_id: renewalLead, due_at: `${d}/${m}/${y}` });
    expect(created.body).toMatchObject({ success: true, message: "Follow-up de reajuste criado." });
    const task = (await admin.get(`/api/tasks/${created.body.id}`)).body.data;
    expect(task).toMatchObject({ lead_id: renewalLead, title: "Follow-up de reajuste", due_date: `${y}-${m}-${d} 09:00:00`, responsible_id: admin.id, status: "aberta", priority: "media" });
    expect(names(await renewals("only_without_future_task=1"))).not.toContain("Carla Reajuste");
    expect((await renewals(`renewal_month=${month}`))[0]).toMatchObject({ no_future_task: 0, next_followup_at: `${y}-${m}-${d} 09:00:00` });

    await admin.post(`/api/leads/${renewalLead}/interactions`, { type: "ligacao", subject: "Contato", description: "Falamos" });
    expect(names(await renewals("only_without_recent_contact=1"))).not.toContain("Carla Reajuste");
  });
});

describe("J09 · dados pendentes", () => {
  it("classifica por gravidade e cliente e resume por tipo", async () => {
    const body = (await admin.get("/api/data-quality?tamanho=100")).body;
    expect(body.pending_days).toBe(30);
    const rows: any[] = body.data;
    // Tudo cabe na página pedida: as contagens abaixo são sobre o conjunto inteiro.
    expect(rows).toHaveLength(body.total);
    const of = (name: string, type: string) => rows.filter((r) => r.client_name === name && r.type_key === type).map((r) => r.problem);
    expect(of("Bruno Sem Dados", "lead")).toEqual(expect.arrayContaining(["sem quantidade de vidas", "sem proximo follow-up", "sem operadora atual", "sem temperatura", "sem valor pago"]));
    expect(of("Bruno Sem Dados", "client")).toEqual(expect.arrayContaining(["sem CPF/CNPJ", "sem telefone", "sem e-mail"]));
    expect(of("Carla Reajuste", "client")).not.toContain("sem telefone");
    expect(of("Elisa Avulsa", "client")).toContain("documento invalido");
    expect(of("Elisa Avulsa", "sale")).toEqual(expect.arrayContaining(["sem contrato", "sem comissao gerada", "implantacao pendente ha mais de 30 dias", "sem data implantacao"]));

    const severities = rows.map((r) => ({ alta: 1, media: 2, baixa: 3 })[r.severity as "alta"]);
    expect(severities).toEqual([...severities].sort());
    expect(body.summary.leads).toBe(rows.filter((r) => r.type_key === "lead").length);
    expect((await admin.get("/api/data-quality?pending_days=9999")).body.pending_days).toBe(365);
  });
});

describe("J09 · anúncios", () => {
  it("cria, filtra, edita e exclui, convertendo números como o legado", async () => {
    expect((await admin.post("/api/ads/campaign", {})).body.message).toBe("Informe o nome.");
    const campaign = (await admin.post("/api/ads/campaign", { name: "Campanha Ágil", external_id: "C-1", status: "active", spend: "1.500,50", leads: "12", ctr: "2,5", roi: "x" })).body.id;
    const adset = (await admin.post("/api/ads/adset", { name: "Conjunto A", campaign_id: campaign, status: "qualquer" })).body.id;
    const ad = (await admin.post("/api/ads/ad", { name: "Criativo A", campaign_id: campaign, adset_id: adset })).body.id;

    expect((await admin.get("/api/ads/campaign?search=agil")).body.data[0]).toMatchObject({ spend: "1500.50", leads: 12, ctr: "2.5000", roi: null, status: "active" });
    expect((await admin.get("/api/ads/adset")).body.data[0]).toMatchObject({ campaign_name: "Campanha Ágil", status: "unknown" });
    expect((await admin.get(`/api/ads/ad?campaign_id=${campaign}`)).body.data[0]).toMatchObject({ campaign_name: "Campanha Ágil", adset_name: "Conjunto A" });
    expect((await admin.post("/api/ads/campaign", { name: "Outra", external_id: "C-1" })).status).toBe(409);

    await admin.post("/api/ads/campaign", { id: campaign, name: "Campanha B", external_id: "C-1", status: "paused" });
    expect((await admin.get(`/api/ads/campaign/${campaign}`)).body.data).toMatchObject({ name: "Campanha B", status: "paused", spend: null });

    expect((await admin.del(`/api/ads/ad/${ad}`)).body.message).toBe("Registro removido.");
    expect((await admin.get("/api/ads/ad")).body.data).toHaveLength(0);
    expect((await admin.del(`/api/ads/ad/${ad}`)).body.message).toBe("Registro inválido.");
  });

  it("consultar pede ver campanhas; gravar pede gerenciar configurações", async () => {
    const viewer = await t.login({ email: "veanuncios@example.test", permissions: { green_crm_view: "1", green_crm_view_marketing: "1", green_crm_manage_settings: "" } });
    expect((await viewer.get("/api/ads/campaign")).status).toBe(200);
    expect((await viewer.post("/api/ads/campaign", { name: "Não pode" })).body.message).toBe("Sem permissão.");
    const denied = await t.login({ email: "semver@example.test" });
    expect((await denied.get("/api/ads/campaign")).status).toBe(403);
    expect((await denied.get("/api/dashboard")).status).toBe(403);
  });

  it("ROI por venda só considera leads com campanha ou anúncio", async () => {
    expect((await admin.get("/api/ads/roi")).body.data).toEqual([]);
    await t.owner.query("update green.leads set campaign_id='C-1' where client_id in (select id from green.clients where name='Davi Fidelidade')");
    const rows = (await admin.get("/api/ads/roi")).body.data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_name: "Davi Fidelidade", campaign_id: "C-1", sale_value: "1500.00", expected_commission: "0.00" });
  });
});

describe("R001–R003 · painel", () => {
  it("calcula indicadores e blocos com os filtros do legado", async () => {
    const body = (await admin.get("/api/dashboard")).body;
    expect(body.data).toMatchObject({
      // 1 dos 3 leads virou venda; a venda sem lead não entra na conversão.
      total_leads: 3, total_sales: 2, total_sale_value: "2200.00", average_ticket: "1100.00", conversion_rate: 33.33,
      upcoming_renewals: 3, pending_implantations: 2, leads_sem_contato: expect.any(Number),
    });
    expect(body.blocks.sales_by_operator.map((r: any) => [r.label, r.total_sales, r.total_value])).toEqual([["BRADESCO", 1, "1500.00"], ["AMIL", 1, "700.00"]]);
    expect(body.blocks.pending_implantations.map((r: any) => r.client_name)).toEqual(["Elisa Avulsa", "Davi Fidelidade"]);
    expect(body.blocks.funnel_by_status.reduce((s: number, r: any) => s + r.total, 0)).toBe(3);

    const filtered = (await admin.get(`/api/dashboard?operator_id=${amil}&date_from=2026-01-01&date_to=2026-01-07`)).body;
    expect(filtered.data).toMatchObject({ total_sales: 1, total_sale_value: "700.00", total_leads: 0, conversion_rate: null });
    expect(filtered.filters).toMatchObject({ date_from: "2026-01-01", operator_id: amil });
  });

  it("lista tarefas atrasadas do consultor", async () => {
    await admin.post("/api/tasks", { lead_id: plainLead, title: "Ligar atrasado", due_date: "2026-01-02" });
    const body = (await admin.get("/api/dashboard")).body;
    expect(body.data.overdue_tasks).toBe(1);
    expect(body.blocks.overdue_tasks[0]).toMatchObject({ title: "Ligar atrasado", client_name: "Bruno Sem Dados" });
    expect((await admin.get("/api/dashboard?consultant_id=999999")).body.data.overdue_tasks).toBe(0);
  });
});
