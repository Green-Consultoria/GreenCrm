/** G33 · agenda financeira: previsto, recebido, saldo, parcial, divergência e a conta de cada parcela. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { naAgenda, naParcela } from "../support/financeiro";

let t: TestApp;
let admin: Session;
let grade: number;
let amil: number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  amil = (await admin.get("/api/lookups")).body.operators.find((o: any) => o.name === "AMIL").id;
  grade = (await admin.post("/api/grades", { name: "Grade G33" })).body.id;
  const version = (await admin.post("/api/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2026-01-01" })).body.id;
  await admin.post("/api/grade-rules", { grade_version_id: version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "0,125", due_offset_months: 0 }] });
});
afterAll(async () => t.close());

const sell = async (extra: Record<string, unknown> = {}) => {
  const res = await admin.post("/api/sales", { quick_client_name: `Cliente ${Math.random()}`, operator_id: amil, sale_value: "1000,00", sale_date: "2026-03-10", commission_grade_id: grade, ...extra });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const rows = async (sale: number) => (await admin.get(`/api/commissions?sale_id=${sale}`)).body.data as any[];
const summary = async (sale: number) => (await admin.get(`/api/commissions/summary?sale_id=${sale}`)).body.data;
const pay = async (id: number, amount: string) =>
  admin.post(`/api/commissions/${id}/payment`, { received_amount: amount, paid_at: "2026-04-10", payment_method: "PIX", ...(await naParcela(t.owner, id)) });
const three = async (sale: number) => {
  const [row] = await rows(sale);
  return [row.expected_amount, row.received_amount, row.open_amount, row.status];
};

describe("G33 · saldo por parcela", () => {
  it("1.000 × 12,5% gera 125; recebidos 50 restam 75; recalcular sem mudança conserva os três", async () => {
    const sale = await sell();
    expect(await three(sale)).toEqual(["125.00", "0.00", "125.00", "Previsto"]);
    const [row] = await rows(sale);
    expect((await pay(row.id, "50,00")).status).toBe(200);
    expect(await three(sale)).toEqual(["125.00", "50.00", "75.00", "Parcial"]);
    expect((await admin.post(`/api/sales/${sale}/recalculate`, await naAgenda(t.owner, sale))).status).toBe(200);
    expect(await three(sale)).toEqual(["125.00", "50.00", "75.00", "Parcial"]);
    expect(await summary(sale)).toMatchObject({
      expected_amount_total: "125.00", received_amount_total: "50.00", open_amount_total: "75.00",
      partial_received_total: "50.00", divergence_amount_total: "0.00", difference_amount_total: "-75.00",
    });
  });

  it("recebido a mais é divergência, sem saldo; estornada sai dos totais", async () => {
    const sale = await sell();
    const [row] = await rows(sale);
    await pay(row.id, "130,00");
    expect(await three(sale)).toEqual(["125.00", "130.00", "0.00", "Divergente"]);
    expect(await summary(sale)).toMatchObject({ divergence_amount_total: "5.00", partial_received_total: "0.00", open_amount_total: "0.00" });
    await admin.post(`/api/commissions/${row.id}/reverse`, { notes: "Devolvido", ...(await naParcela(t.owner, row.id)) });
    expect(await summary(sale)).toMatchObject({ expected_amount_total: "0.00", received_amount_total: "0.00", divergence_amount_total: "0.00" });
  });

  it("a parcela explica a conta e guarda o histórico das baixas", async () => {
    const sale = await sell();
    const [row] = await rows(sale);
    await pay(row.id, "50,00");
    await pay(row.id, "25,00");
    const detail = (await admin.get(`/api/commissions/${row.id}`)).body;
    expect(detail.data).toMatchObject({ base_amount: "1000.00", commission_rate: "0.1250", expected_amount: "125.00", open_amount: "50.00" });
    expect(detail.calculation.lines).toEqual(["Grade Grade G33, versão V1.", "R$ 1.000,00 × 12,5% = R$ 125,00"]);
    expect(detail.history.map((e: any) => [e.label, e.amount, e.notes])).toEqual([["Baixa", "50.00", "PIX"], ["Baixa", "25.00", "PIX"]]);
  });

  it("agenda à mão e ajuste não inventam percentual", async () => {
    const sale = await sell({ commission_grade_id: "" });
    await admin.post("/api/commissions/generate", { sale_id: sale, schedule: [{ expected_amount: "80,00", due_month: 5, due_year: 2026 }] });
    const adjustment = (await admin.post("/api/commissions/adjustment", { sale_id: sale, amount: "-10,00", notes: "Desconto", ...(await naAgenda(t.owner, sale)) })).body.id;
    const manual = (await rows(sale)).find((r) => r.commission_type === "comissao");
    expect((await admin.get(`/api/commissions/${manual.id}`)).body.calculation.lines).toEqual(["Agenda lançada à mão.", "Valor esperado informado: R$ 80,00."]);
    const detail = (await admin.get(`/api/commissions/${adjustment}`)).body;
    expect(detail.calculation.lines).toEqual(["Ajuste manual, sem cálculo por percentual.", "Valor esperado informado: R$ -10,00."]);
    expect(detail.history.map((e: any) => [e.label, e.amount])).toEqual([["Ajuste criado", "-10.00"]]);
  });

  it("sem auditoria não há histórico; sem alcance financeiro a parcela não existe", async () => {
    const [row] = await rows(await sell());
    const permissions = { green_crm_view: "1", green_crm_view_commissions: "1" };
    const viewer = await t.login({ email: "semauditoria@example.test", permissions });
    expect((await viewer.get(`/api/commissions/${row.id}`)).body.history).toBeNull();
    const outside = await t.login({ email: "semalcance@example.test", permissions, scopes: { carteira: "none", vendas: "none", financeiro: "none" } });
    expect((await outside.get(`/api/commissions/${row.id}`)).status).toBe(404);
  });
});
