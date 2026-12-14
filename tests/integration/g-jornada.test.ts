/** Jornada da seção 1 do plano: da chegada pela Meta até a conferência do gerente, sem nada duplicado. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meta } from "@green/db";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";
import { fakeLead } from "../support/graph";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "bia"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => t.close());

const event = fakeLead("700000000000077", { full_name: "Paula Jornada", phone_number: "11977776666" }, { campaign_name: "Campanha Sintética" });

describe("jornada: Meta → distribuição → cotação → venda → implantação", () => {
  let leadId = 0;
  let quoteId = 0;
  let saleId = 0;
  let options: { id: number; plan_name: string }[] = [];

  it("o lead da Meta chega sem responsável e fica na fila do gerente", async () => {
    expect(await meta.processLead(t.workerDb, event, 0)).toBe("created");
    const queue = (await who.lia!.get("/api/leads?unassigned=1&search=Paula")).body;
    expect(queue.total).toBe(1);
    leadId = queue.data[0].id;
    expect((await who.ana!.get("/api/leads?search=Paula")).body.total).toBe(0);
  });

  it("o gerente entrega para Ana; Caio não recebe nenhum dado", async () => {
    expect((await who.lia!.post(`/api/leads/${leadId}/transfer`, { owner_id: s.id.ana, reason: "Distribuição da manhã" })).status).toBe(200);
    expect((await who.ana!.get(`/api/leads/${leadId}`)).body.lead.owner_name).toContain("Ana");
    expect((await who.caio!.get(`/api/leads/${leadId}`)).status).toBe(404);
    for (const url of ["/api/leads", "/api/kanban", "/api/tasks", "/api/dashboard", "/api/data-quality", "/api/sales/search-clients"]) {
      expect(JSON.stringify((await who.caio!.get(url)).body), url).not.toContain("Paula");
    }
  });

  it("Ana registra o contato, agenda o retorno e compara duas opções", async () => {
    expect((await who.ana!.post(`/api/leads/${leadId}/interactions`, { interaction_type: "ligacao", subject: "Primeiro contato" })).status).toBe(200);
    expect((await who.ana!.post(`/api/leads/${leadId}/tasks`, { title: "Retornar com propostas", due_date: "2030-01-10T10:00" })).status).toBe(200);
    const quote = await who.ana!.post("/api/quotes", { lead_id: leadId, operator_id: s.operator, plan_name: "Enfermaria", monthly_value: "900,00" });
    quoteId = quote.body.id;
    await who.ana!.post("/api/quote-options", { quote_id: quoteId, operator_id: s.operator, plan_name: "Apartamento", monthly_value: "1200,00" });
    options = (await who.ana!.get(`/api/quotes/${quoteId}`)).body.options;
    expect(options).toHaveLength(2);
  });

  it("com duas opções o aceite exige escolha, e a escolhida fica congelada", async () => {
    const unclear = await who.ana!.post(`/api/quotes/${quoteId}/accept`);
    expect(unclear.status).toBe(422);
    expect(unclear.body.require_option).toBe(true);
    const chosen = options.find((o) => o.plan_name === "Apartamento")!;
    expect((await who.ana!.post(`/api/quotes/${quoteId}/accept`, { option_id: chosen.id })).status).toBe(200);
    expect((await who.ana!.post(`/api/quotes/${quoteId}/accept`, { option_id: chosen.id })).status).toBe(200);
    expect((await who.ana!.post(`/api/quotes/${quoteId}/accept`, { option_id: options.find((o) => o.id !== chosen.id)!.id })).status).toBe(409);
    expect((await who.ana!.post("/api/quote-options", { quote_id: quoteId, plan_name: "Depois", monthly_value: "1,00" })).status).toBe(409);
    expect((await who.ana!.post("/api/quotes", { id: quoteId, lead_id: leadId, status: "Rascunho" })).status).toBe(409);
    const accepted = await t.owner.query("select 1 from green.interactions where lead_id=$1 and subject='Cotação aceita'", [leadId]);
    expect(accepted).toHaveLength(1);
    // A base não tem "Proposta aceita": o aceite leva para "Negociação", como no sistema antigo.
    expect((await who.ana!.get(`/api/leads/${leadId}`)).body.lead.status_title).toBe("Negociação");
  });

  it("converter abre a venda certa, com a implantação pendente", async () => {
    const converted = await who.ana!.post(`/api/quotes/${quoteId}/convert`);
    expect(converted.status).toBe(200);
    saleId = converted.body.id;
    const sale = (await who.ana!.get(`/api/sales/${saleId}`)).body;
    expect(sale.sale).toMatchObject({ sale_value: "1200.00", plan_name: "Apartamento", status: "Vendida", implantation_status: "pendente", lead_id: leadId });
    expect(sale.progress).toEqual({ completed: 0, total: 9 });
    const record = (await who.ana!.get(`/api/leads/${leadId}`)).body;
    expect(record.lead.status_title).toBe("Vendido");
    expect(record.sales.map((row: any) => row.id)).toEqual([saleId]);
  });

  it("o financeiro vê que a comissão precisa ser configurada", async () => {
    const sale = (await who.bia!.get(`/api/sales/${saleId}`)).body;
    expect(sale.sale.commission_status).toBe("comissao_nao_configurada");
    expect(sale.commissions).toEqual([]);
    const pending = (await who.bia!.get("/api/data-quality")).body.data;
    expect(pending.some((row: any) => row.sale_id === saleId && row.problem === "sem comissao gerada")).toBe(true);
  });

  it("o gerente acompanha a evolução sem acessar o cofre privado", async () => {
    const sale = (await who.lia!.get(`/api/sales/${saleId}`)).body;
    expect(sale.sale.client_name).toBe("Paula Jornada");
    const history = (await who.lia!.get(`/api/leads/${leadId}`)).body.interactions.map((i: any) => i.subject);
    expect(history).toEqual(expect.arrayContaining(["Oportunidade transferida", "Primeiro contato", "Cotação aceita", "Venda criada", "Status alterado"]));
    expect((await who.lia!.get("/api/passwords")).status).toBe(403);
    expect((await who.caio!.get(`/api/sales/${saleId}`)).status).toBe(404);
  });

  it("repetir o evento e a conversão não duplica nada", async () => {
    const count = async () => (await t.owner.one("select (select count(*) from green.leads)::int as leads, (select count(*) from green.sales)::int as sales, (select count(*) from green.clients)::int as clients"))!;
    const before = await count();
    expect(await meta.processLead(t.workerDb, event, 0)).toBe("duplicate");
    const again = await who.ana!.post(`/api/quotes/${quoteId}/convert`);
    expect(again.status).toBe(409);
    expect(again.body.sale_id).toBe(saleId);
    expect(await count()).toEqual(before);
    expect((await who.ana!.get(`/api/leads/${leadId}`)).body.lead.owner_id).toBe(s.id.ana);
  });

  it("F03: ficha e funil seguem as mesmas regras de status", async () => {
    const record = (await who.ana!.get(`/api/leads/${leadId}`)).body;
    const statuses = (await who.ana!.get("/api/lookups")).body.statuses;
    const id = (title: string) => statuses.find((st: any) => st.title === title).id;
    const form = { id: leadId, client_id: record.client.id, name: record.client.name, phone: "11977776666" };
    // Com venda ativa não se sai de Vendido, por nenhum dos dois caminhos.
    expect((await who.ana!.post("/api/leads", { ...form, status_id: id("Novo") })).status).toBe(409);
    expect((await who.ana!.post("/api/kanban/move", { lead_id: leadId, status_id: id("Novo") })).status).toBe(409);
    // Perdido pede motivo nos dois; Vendido só pela venda.
    const other = s.lead.souza;
    const souza = (await who.ana!.get(`/api/leads/${other}`)).body;
    const edit = { id: other, client_id: souza.client.id, name: souza.client.name };
    expect((await who.ana!.post("/api/leads", { ...edit, status_id: id("Perdido") })).body.require_lost_reason).toBe(true);
    expect((await who.ana!.post("/api/leads", { ...edit, status_id: id("Vendido") })).status).toBe(409);
    expect((await who.ana!.post("/api/leads", { ...edit, status_id: id("Perdido"), lost_reason: "Sem orçamento" })).status).toBe(200);
    expect((await t.owner.one("select lost_reason from green.leads where id=$1", [other]))!.lost_reason).toBe("Sem orçamento");
  });
});
