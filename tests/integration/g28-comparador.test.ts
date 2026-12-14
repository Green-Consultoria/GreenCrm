/** G28 · comparador: cada mudança vira revisão, o aceite registra opção e versão e "enviada" é só uma marca. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
let ana: Session;
let quote: number;

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  ana = await t.signIn("ana@example.test");
  quote = (await ana.post("/api/quotes", { lead_id: s.lead.souza, operator_id: s.operator, plan_name: "Alfa", monthly_value: "900,00" })).body.id;
});
afterAll(async () => t.close());

const view = async () => (await ana.get(`/api/quotes/${quote}`)).body;
const option = (plan_name: string, monthly_value: string, extra: Record<string, unknown> = {}) =>
  ana.post("/api/quote-options", { quote_id: quote, operator_id: s.operator, plan_name, monthly_value, ...extra });

describe("G28 · revisões", () => {
  it("cada mudança de conteúdo gera uma versão, e gravar igual não gera", async () => {
    expect((await view()).quote.version).toBe(1);
    const beta = (await option("Beta", "800,00")).body.id;
    await option("Gama", "700,00");
    expect((await view()).quote.version).toBe(3);
    expect((await option("Beta", "800,00", { option_id: beta })).status).toBe(200);
    expect((await view()).quote.version).toBe(3);
    await option("Beta", "820,00", { option_id: beta });
    const seen = await view();
    expect(seen.quote.version).toBe(4);
    expect(seen.options).toHaveLength(3);
    expect(seen.revisions[0]).toMatchObject({ version: 4, change: "Opção alterada", detail: "AMIL - Beta: R$ 800,00 para R$ 820,00", user_name: "Ana Consultora" });
  });

  it("marcar enviada só registra a versão enviada", async () => {
    expect((await ana.post(`/api/quotes/${quote}/send`)).status).toBe(200);
    expect((await view()).quote).toMatchObject({ status: "Enviada", sent_version: 4, version: 4 });
    await option("Delta", "650,00");
    expect((await view()).quote).toMatchObject({ sent_version: 4, version: 5 });
  });

  it("o aceite registra opção e versão e recusa tela desatualizada", async () => {
    const chosen = (await view()).options.find((o: any) => o.plan_name === "Gama");
    const stale = await ana.post(`/api/quotes/${quote}/accept`, { option_id: chosen.id, version: 4 });
    expect([stale.status, stale.body.message]).toEqual([409, "A cotação mudou enquanto a janela estava aberta. Confira e confirme de novo."]);
    expect((await ana.post(`/api/quotes/${quote}/accept`, { option_id: chosen.id, version: 5 })).status).toBe(200);

    const after = await view();
    expect(after.quote).toMatchObject({ status: "Aceita", accepted_version: 5, selected_option_id: chosen.id });
    expect(after.revisions[0]).toMatchObject({ version: 5, change: "Aceita", detail: "AMIL - Gama: R$ 700,00" });
    const note = await t.owner.one("select description from green.interactions where lead_id=$1 and subject='Cotação aceita'", [s.lead.souza]);
    expect(note!.description).toBe(`${after.quote.quote_code} (versão 5) marcada como aceita: AMIL - Gama, R$ 700,00. A venda ainda precisa ser criada.`);
  });

  it("quem não alcança a oportunidade não vê a cotação nem as revisões", async () => {
    const duda = await t.signIn("duda@example.test");
    expect((await duda.get(`/api/quotes/${quote}`)).body).toMatchObject({ quote: null, revisions: [] });
  });
});
