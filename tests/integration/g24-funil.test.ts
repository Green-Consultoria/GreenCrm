/** G24 · funil: total e valor no alcance de quem olha, regras iguais por qualquer entrada e conflito sem efeito. */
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
  for (const key of ["admin", "lia", "ana", "caio", "duda"]) who[key] = await t.signIn(`${key}@example.test`);
  for (const row of await t.owner.query("select id, title from green.lead_statuses")) status[row.title as string] = row.id as number;
});
afterAll(async () => t.close());

const column = async (key: string, title: string, query = "") =>
  ((await who[key]!.get(`/api/kanban${query}`)).body.columns as any[]).find((c) => c.title === title)!;
const lead = async (key: string, name: string, proposed_value: string, extra: Record<string, unknown> = {}) => {
  const res = await who[key]!.post("/api/leads", { name, proposed_value, status_id: status.Novo, ...extra });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const statusOf = async (id: number) => (await t.owner.one("select status_id from green.leads where id=$1", [id]))!.status_id as number;
const move = (key: string, lead_id: number, to: string, extra: Record<string, unknown> = {}) => who[key]!.post("/api/kanban/move", { lead_id, status_id: status[to], ...extra });

describe("G24 · totais por etapa", () => {
  it("contam e somam só o que a pessoa enxerga, inclusive na busca", async () => {
    await lead("ana", "Funil Um", "1000,50");
    await lead("ana", "Funil Dois", "200,00");
    await lead("caio", "Funil Três", "30,00");
    await lead("duda", "Funil Quatro", "4,00");
    expect(await column("ana", "Novo", "?search=Funil")).toMatchObject({ total: 2, value: "1200.50" });
    expect(await column("lia", "Novo", "?search=Funil")).toMatchObject({ total: 3, value: "1230.50" });
    expect(await column("admin", "Novo", "?search=Funil")).toMatchObject({ total: 4, value: "1234.50" });
    expect(await column("ana", "Perdido")).toMatchObject({ total: 0, value: "0" });
  });
});

describe("G24 · regras de etapa por qualquer entrada", () => {
  it("Perdido pede motivo e Vendido só nasce de venda, no funil, no formulário e no cadastro", async () => {
    const id = await lead("ana", "Regra Um", "10,00");
    const client = (await who.ana!.get(`/api/leads/${id}`)).body.client.id;
    const edit = { id, client_id: client, name: "Regra Um" };
    for (const res of [await move("ana", id, "Perdido"), await who.ana!.post("/api/leads", { ...edit, status_id: status.Perdido })]) {
      expect([res.status, res.body.require_lost_reason]).toEqual([422, true]);
    }
    for (const res of [
      await move("ana", id, "Vendido"),
      await who.ana!.post("/api/leads", { ...edit, status_id: status.Vendido }),
      await who.ana!.post("/api/leads", { name: "Nasce Vendido", status_id: status.Vendido }),
    ]) expect(res.status).toBe(409);
    expect(await statusOf(id)).toBe(status.Novo);
    expect((await move("ana", id, "Perdido", { lost_reason: "Sem orçamento" })).status).toBe(200);
  });

  it("cartão movido por outra pessoa não é movido de novo por uma tela desatualizada", async () => {
    const id = await lead("ana", "Conflito Um", "10,00");
    expect((await move("lia", id, "Negociação", { from_status_id: status.Novo })).status).toBe(200);
    const stale = await move("ana", id, "Perdido", { from_status_id: status.Novo, lost_reason: "Desistiu" });
    expect([stale.status, stale.body.message]).toEqual([409, "Esta oportunidade já saiu desta etapa. O quadro foi atualizado."]);
    expect(await statusOf(id)).toBe(status["Negociação"]);
    expect((await move("ana", id, "Perdido", { from_status_id: status["Negociação"], lost_reason: "Desistiu" })).status).toBe(200);
  });

  it("aceitar uma cotação antiga não tira do Vendido a oportunidade já vendida", async () => {
    const id = await lead("ana", "Vendida Um", "500,00");
    const quote = async () => (await who.ana!.post("/api/quotes", { lead_id: id, operator_id: s.operator, plan_name: "Plano", monthly_value: "500,00" })).body.id as number;
    const old = await quote();
    const chosen = await quote();
    expect((await who.ana!.post(`/api/quotes/${chosen}/accept`)).status).toBe(200);
    expect((await who.ana!.post(`/api/quotes/${chosen}/convert`)).status).toBe(200);
    expect(await statusOf(id)).toBe(status.Vendido);
    await who.ana!.post(`/api/quotes/${old}/accept`);
    expect(await statusOf(id)).toBe(status.Vendido);
  });
});
