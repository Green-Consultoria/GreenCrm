/** G27 · cadastros: vigência e inativação sem apagar histórico; etapa em uso exige destino. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
const status: Record<string, number> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "ana"]) who[key] = await t.signIn(`${key}@example.test`);
  for (const row of await t.owner.query("select id, title from green.lead_statuses")) status[row.title as string] = row.id as number;
});
afterAll(async () => t.close());

const admin = () => who.admin!;
const lookups = async () => (await who.ana!.get("/api/lookups")).body;
const newPlan = async (name: string, extra: Record<string, unknown> = {}) => {
  const res = await admin().post("/api/settings/plans", { name, operator_id: s.operator, ...extra });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const plan = async (id: number) => (await lookups()).plans.find((p: any) => p.id === id);

describe("G27 · planos e operadoras", () => {
  it("fora da vigência ou inativo deixa de ser sugerido e continua no contrato antigo", async () => {
    const id = await newPlan("Plano Vigente");
    expect((await plan(id)).suggested).toBe(true);
    const client = (await who.ana!.get(`/api/leads/${s.lead.souza}`)).body.client.id;
    const sale = await who.ana!.post("/api/sales", { lead_id: s.lead.souza, client_id: client, plan_id: id, sale_date: "2026-03-01", sale_value: "300,00", operator_id: s.operator });
    expect(sale.status).toBe(200);

    expect((await admin().post("/api/settings/plans", { id, name: "Plano Vigente", operator_id: s.operator, status: "Inativo" })).status).toBe(200);
    expect((await plan(id)).suggested).toBe(false);
    const contract = (await who.ana!.get(`/api/sales/${sale.body.id}`)).body;
    expect(contract.sale).toMatchObject({ plan_id: id, plan_name: "PLANO VIGENTE" });

    expect((await plan(await newPlan("Plano Vencido", { valid_until: "2020-12-31" }))).suggested).toBe(false);
    expect((await plan(await newPlan("Plano Futuro", { valid_from: "2035-01-01" }))).suggested).toBe(false);
    const backwards = await admin().post("/api/settings/plans", { name: "Plano Invertido", operator_id: s.operator, valid_from: "2030-01-02", valid_until: "2030-01-01" });
    expect([backwards.status, backwards.body.message]).toEqual([400, "O fim da vigência não pode ser anterior ao começo."]);
  });

  it("a lista de configurações mostra onde cada cadastro é usado", async () => {
    const operator = (await admin().get("/api/settings/operators")).body.data.find((o: any) => o.id === s.operator);
    expect(operator.uses).toContain("venda");
    expect(operator.uses).toContain("plano");
    // Quem não configura lê o cadastro sem as contagens da empresa e não grava.
    const seen = (await who.ana!.get("/api/settings/operators")).body.data.find((o: any) => o.id === s.operator);
    expect(seen.uses).toBeUndefined();
    expect((await who.ana!.post("/api/settings/operators", { name: "Sem Permissão" })).status).toBe(403);
  });
});

describe("G27 · etapas", () => {
  const inactivate = (title: string, extra: Record<string, unknown> = {}) => admin().post("/api/settings/statuses", { id: status[title], title, sort: 3, active: 0, ...extra });

  it("etapa em uso exige destino, move as oportunidades e sai do funil", async () => {
    const lead = (await who.ana!.post("/api/leads", { name: "Migra de Etapa", status_id: status["Em atendimento"] })).body.id as number;
    const blocked = await inactivate("Em atendimento");
    expect([blocked.status, blocked.body.require_destination, blocked.body.in_use]).toEqual([422, true, 1]);
    expect((await inactivate("Em atendimento", { destination_id: status.Vendido })).status).toBe(400);
    const done = await inactivate("Em atendimento", { destination_id: status["Negociação"] });
    expect([done.status, done.body.moved]).toEqual([200, 1]);

    const record = (await who.ana!.get(`/api/leads/${lead}?aba=history`)).body;
    expect(record.lead.status_id).toBe(status["Negociação"]);
    expect(record.interactions[0]).toMatchObject({ subject: "Status alterado", description: "Status alterado de Em atendimento para Negociação. A etapa anterior foi inativada." });
    expect((await who.ana!.get("/api/kanban")).body.columns.map((c: any) => c.title)).not.toContain("Em atendimento");
    const refused = await who.ana!.post("/api/kanban/move", { lead_id: lead, status_id: status["Em atendimento"] });
    expect([refused.status, refused.body.message]).toEqual([409, "Esta etapa está inativa."]);
    expect((await lookups()).statuses.find((x: any) => x.id === status["Em atendimento"]).active).toBe(false);
  });

  it("as etapas de que o sistema depende não podem ser inativadas", async () => {
    for (const title of ["Novo", "Vendido", "Perdido"]) {
      const res = await inactivate(title, { destination_id: status["Negociação"] });
      expect([res.status, res.body.message]).toEqual([409, `A etapa ${title} é usada pelo sistema e não pode ser inativada.`]);
    }
  });
});
