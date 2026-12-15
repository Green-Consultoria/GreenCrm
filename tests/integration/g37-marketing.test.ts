/** G37 · gasto declarado separado dos resultados do CRM, atribuição por campanha, conjunto e anúncio. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedScenario, type Scenario } from "../support/cenario";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";

let t: TestApp;
let s: Scenario;
let admin: Session;
let mara: Session;
const id: Record<string, number> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  admin = await t.signIn("admin@example.test", s.id.admin);
  mara = await t.signIn("mara@example.test", s.id.mara);

  const save = async (kind: string, body: object) => {
    const res = await admin.post(`/api/ads/${kind}`, body);
    expect(res.status).toBe(200);
    return res.body.id as number;
  };
  id.camp = await save("campaign", { name: "Campanha A", external_id: "C-A", spend: "300,00" });
  id.other = await save("campaign", { name: "Campanha B", external_id: "C-B" });
  id.set = await save("adset", { name: "Conjunto A1", external_id: "S-A1", campaign_id: id.camp, spend: "200,00" });
  id.ad = await save("ad", { name: "Anúncio A1a", external_id: "AD-1", adset_id: id.set });

  // Três leads de anúncio: um só com a campanha, um só com o anúncio, um com os dois apontando lugares diferentes.
  const lead = async (name: string, ids: { campaign_id?: string; adset_id?: string; ad_id?: string }, created: string) => {
    const created_id = (await admin.post("/api/leads", { name })).body.id as number;
    await t.owner.update("leads", created_id, { campaign_id: ids.campaign_id ?? null, adset_id: ids.adset_id ?? null, ad_id: ids.ad_id ?? null, created_at: created });
    return created_id;
  };
  id.direct = await lead("Lead Campanha", { campaign_id: "C-A" }, "2026-02-10 10:00");
  id.viaAd = await lead("Lead Anúncio", { ad_id: "AD-1" }, "2026-03-10 10:00");
  id.crossed = await lead("Lead Cruzado", { campaign_id: "C-B", ad_id: "AD-1" }, "2026-03-11 10:00");
  id.lost = await lead("Lead Sem Cadastro", { campaign_id: "C-ZZ" }, "2026-03-12 10:00");

  const sell = async (leadId: number, value: string) => {
    const client = (await admin.get(`/api/leads/${leadId}`)).body.lead.client_id;
    const sale = (await admin.post("/api/sales", { lead_id: leadId, client_id: client, sale_value: value, sale_date: "2026-03-20", operator_id: s.operator })).body.id as number;
    return sale;
  };
  const part = (saleId: number, expected: string, received: string) =>
    t.owner.insert("commission_installments", {
      sale_id: saleId, installment_no: 1, commission_type: "comissao", due_date: "2026-04-10", due_month: 4, due_year: 2026,
      base_amount: "1000.00", expected_amount: expected, received_amount: received, status: received === "0.00" ? "Previsto" : "Recebido",
    });
  await part(await sell(id.viaAd, "1.000,00"), "500.00", "450.00");
  await part(await sell(id.lost, "900,00"), "100.00", "0.00");
});
afterAll(() => t.close());

const list = async (user: Session, kind: string) => (await user.get(`/api/ads/${kind}`)).body;
const of = (rows: any[], name: string) => rows.find((r) => r.name === name);

describe("G37 · atribuição e indicadores", () => {
  it("campanha, conjunto e anúncio contam os mesmos leads, cada venda uma vez", async () => {
    const campaigns = (await list(admin, "campaign")).data;
    // O identificador da campanha no lead vale antes do caminho pelo anúncio: o cruzado fica só na B.
    expect(of(campaigns, "Campanha A")).toMatchObject({ record_leads: 2, record_sales: 1, record_commission: "500.00", record_received: "450.00", record_cpl: "150.00", record_return: "50.00" });
    expect(of(campaigns, "Campanha B")).toMatchObject({ record_leads: 1, record_sales: 0 });
    expect(campaigns.reduce((total: number, c: any) => total + c.record_sales, 0)).toBe(1);
    expect(of((await list(admin, "adset")).data, "Conjunto A1")).toMatchObject({ record_leads: 2, record_sales: 1, record_cpl: "100.00", record_return: "125.00" });
    expect(of((await list(admin, "ad")).data, "Anúncio A1a")).toMatchObject({ campaign_name: "Campanha A", record_leads: 2, record_sales: 1 });
  });

  it("sem gasto, ou sem leads, o indicador fica indisponível", async () => {
    const campaigns = (await list(admin, "campaign")).data;
    expect(of(campaigns, "Campanha B")).toMatchObject({ spend: null, record_cpl: null, record_return: null });
    expect(of((await list(admin, "ad")).data, "Anúncio A1a")).toMatchObject({ record_cpl: null, record_return: null });
    await admin.post("/api/ads/campaign", { id: id.other, name: "Campanha B", external_id: "C-B", spend: "0" });
    expect(of((await list(admin, "campaign")).data, "Campanha B")).toMatchObject({ record_cpl: null, record_return: null });
  });

  it("o período do gasto limita os leads que entram na conta", async () => {
    await admin.post("/api/ads/campaign", { id: id.camp, name: "Campanha A", external_id: "C-A", spend: "300,00", spend_from: "2026-03-01", spend_to: "2026-03-31" });
    expect(of((await list(admin, "campaign")).data, "Campanha A")).toMatchObject({ record_leads: 1, record_cpl: "300.00", spend_from: "2026-03-01" });
    const invalid = await admin.post("/api/ads/campaign", { id: id.camp, name: "Campanha A", spend_from: "2026-04-01", spend_to: "2026-03-01" });
    expect(invalid.body.message).toBe("O período do gasto termina antes de começar.");
  });

  it("o anúncio não fica em campanha diferente da do conjunto", async () => {
    const res = await admin.post("/api/ads/ad", { name: "Errado", external_id: "AD-9", campaign_id: id.other, adset_id: id.set });
    expect([res.status, res.body.message]).toEqual([400, "O conjunto escolhido pertence a outra campanha."]);
  });

  it("os não atribuídos aparecem em contagem, sem nomes", async () => {
    const body = await list(admin, "campaign");
    const lost = body.unattributed.find((r: any) => r.campaign_id === "C-ZZ");
    expect(lost).toMatchObject({ leads: 1, sales: 1 });
    expect(JSON.stringify(body.unattributed)).not.toMatch(/Lead Sem Cadastro/);
    // O lead do cenário veio da Meta sem identificação de campanha conhecida.
    expect(body.unattributed.reduce((total: number, r: any) => total + r.leads, 0)).toBeGreaterThanOrEqual(2);
  });
});

describe("G37 · marketing não recebe carteira nem valores que não vê", () => {
  it("vê agregados sem nomes e sem comissão, e a ROI por venda não traz linhas", async () => {
    const body = await list(mara, "campaign");
    const campaign = of(body.data, "Campanha A");
    expect(campaign).toHaveProperty("record_leads");
    expect(campaign).not.toHaveProperty("record_commission");
    expect(campaign).not.toHaveProperty("record_return");
    expect(JSON.stringify(body)).not.toMatch(/Lead Campanha|Lead Anúncio|Família Souza/);
    expect((await mara.get("/api/ads/roi")).body.data).toEqual([]);
  });
});
