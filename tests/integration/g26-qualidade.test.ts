/** G26 · qualidade cadastral: prioridade por gravidade e idade, responsável no alcance e arquivamento sem perder venda. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
const id: Record<string, number> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio"]) who[key] = await t.signIn(`${key}@example.test`);
  for (const key of ["ana", "caio"]) id[key] = (await t.owner.one("select id from green.profiles where email=$1", [`${key}@example.test`]))!.id as number;
  await t.owner.query("update green.leads set created_at=now() - interval '40 days' where id=$1", [s.lead.lima]);
});
afterAll(async () => t.close());

const pending = async (key: string, query = "") => (await who[key]!.get(`/api/data-quality?tamanho=100&${query}`)).body;
const ofLead = (rows: any[], lead: number) => rows.filter((r) => r.type_key === "lead" && r.record_id === lead).map((r) => r.problem as string);

describe("G26 · prioridade", () => {
  it("ordena por gravidade e, dentro dela, pela pendência mais antiga, com responsável", async () => {
    const rows: any[] = (await pending("lia")).data;
    const rank = { alta: 1, media: 2, baixa: 3 } as Record<string, number>;
    expect(rows.map((r) => [rank[r.severity], -r.age_days])).toEqual([...rows.map((r) => [rank[r.severity], -r.age_days])].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!));
    const oldest = rows.find((r) => r.type_key === "lead" && r.record_id === s.lead.lima)!;
    expect(oldest).toMatchObject({ severity: "alta", age_days: 40, owner_id: id.caio, responsible_name: "Caio Consultor" });
  });

  it("filtra por responsável sem abrir o que está fora do alcance", async () => {
    const mine = await pending("lia", `responsible_id=${id.caio}`);
    expect(mine.total).toBeGreaterThan(0);
    expect(mine.data.every((r: any) => r.owner_id === id.caio)).toBe(true);
    expect(mine.summary.leads).toBe(mine.data.filter((r: any) => r.type_key === "lead").length);
    expect(await pending("ana", `responsible_id=${id.caio}`)).toMatchObject({ total: 0, summary: { clients: 0, leads: 0 } });
    expect(mine.members.map((m: any) => m.id)).toContain(id.ana);
  });
});

describe("G26 · correção e arquivamento", () => {
  it("o que foi resolvido sai da lista", async () => {
    const lead = s.lead.souza;
    expect(ofLead((await pending("ana")).data, lead)).toContain("sem proximo follow-up");
    expect((await who.ana!.post(`/api/leads/${lead}/followup`, { next_followup_at: "2035-01-10T09:00" })).status).toBe(200);
    expect(ofLead((await pending("ana")).data, lead)).not.toContain("sem proximo follow-up");
  });

  it("oportunidade encerrada não pede próximo retorno", async () => {
    const lost = (await t.owner.one("select id from green.lead_statuses where title='Perdido'"))!.id;
    const created = await who.ana!.post("/api/leads", { name: "Encerrada Sintética" });
    const lead = created.body.id as number;
    expect((await who.ana!.post("/api/kanban/move", { lead_id: lead, status_id: lost, lost_reason: "Preço" })).status).toBe(200);
    expect(ofLead((await pending("ana")).data, lead)).not.toContain("sem proximo follow-up");
  });

  it("arquivar oportunidade vendida mantém venda e parcelas e pede destino para a tarefa aberta", async () => {
    const lead = (await who.caio!.post("/api/leads", { name: "Vendida Arquivada", proposed_value: "300,00" })).body.id as number;
    const client = (await who.caio!.get(`/api/leads/${lead}`)).body.client.id;
    const sale = await who.caio!.post("/api/sales", { lead_id: lead, client_id: client, sale_date: "2026-03-01", sale_value: "300,00", operator_id: s.operator, consultant_id: id.caio });
    expect(sale.status).toBe(200);
    expect((await who.caio!.post(`/api/leads/${lead}/tasks`, { title: "Cobrar documento" })).status).toBe(200);
    const totals = async () => t.owner.one("select count(*)::int as sales, (select count(*)::int from green.commission_installments i join green.sales x on x.id=i.sale_id where x.lead_id=$1 and not i.deleted) as parts from green.sales where lead_id=$1 and not deleted", [lead]);
    const before = await totals();
    expect((await who.caio!.del(`/api/leads/${lead}`)).status).toBe(422);
    expect((await who.caio!.del(`/api/leads/${lead}?tarefas=cancelar`)).status).toBe(200);
    expect(await totals()).toEqual(before);
    expect(ofLead((await pending("caio")).data, lead)).toEqual([]);
    expect((await who.caio!.get(`/api/sales/${sale.body.id}`)).status).toBe(200);
  });
});
