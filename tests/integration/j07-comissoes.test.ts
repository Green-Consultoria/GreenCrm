import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { naAgenda, naParcela } from "../support/financeiro";

let t: TestApp;
let admin: Session;
let saleId: number;
let leadId: number;
beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  const amil = (await admin.get("/api/lookups")).body.operators.find((o: any) => o.name === "AMIL").id;
  const gradeId = (await admin.post("/api/grades", { name: "Financeiro" })).body.id;
  const versionId = (await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "V" })).body.id;
  await admin.post("/api/grade-rules", {
    grade_version_id: versionId, operator_id: amil,
    installments: [1, 2, 3].map((n) => ({ installment_no: n, commission_rate: "0,5", due_offset_months: n - 1 })),
  });
  leadId = (await admin.post("/api/leads", { name: "Cliente Comissão" })).body.id;
  saleId = (await admin.post("/api/sales", { lead_id: leadId, client_id: (await admin.get(`/api/leads/${leadId}`)).body.lead.client_id, sale_date: "2026-01-15", sale_value: "1000", operator_id: amil, commission_grade_id: gradeId })).body.id;
});
afterAll(async () => t.close());

const installments = async (): Promise<any[]> =>
  (await admin.get(`/api/commissions?sale_id=${saleId}`)).body.data.sort((a: any, b: any) => a.id - b.id);
const pay = async (id: number, body: Record<string, unknown>) => admin.post(`/api/commissions/${id}/payment`, { ...body, ...(await naParcela(t.owner, id)) });
const recalculate = async (session = admin) => session.post(`/api/sales/${saleId}/recalculate`, await naAgenda(t.owner, saleId));
const summary = async (query = "") => (await admin.get(`/api/commissions/summary?sale_id=${saleId}${query}`)).body.data;

describe("J07 · baixas, recálculo, ajuste, estorno e cancelamento", () => {
  it("gera três parcelas de R$ 500", async () => {
    expect((await installments()).map((i) => [i.installment_no, i.expected_amount, i.status])).toEqual([
      [1, "500.00", "Previsto"], [2, "500.00", "Previsto"], [3, "500.00", "Previsto"],
    ]);
    expect(await summary()).toMatchObject({ expected_amount_total: "1500.00", open_amount_total: "1500.00", overdue_amount_total: "1500.00", difference_amount_total: "-1500.00" });
  });

  it("baixa parcial, depois total, e excedente vira Divergente", async () => {
    const [first, second] = await installments();
    expect((await pay(first.id, { received_amount: "0", paid_at: "2026-02-01T10:00" })).body.message).toBe("Valor recebido deve ser maior que zero.");
    expect((await pay(first.id, { received_amount: "200", paid_at: "" })).body.message).toBe("Informe a data de pagamento.");
    await pay(first.id, { received_amount: "200,00", paid_at: "2026-02-01T10:00", payment_method: "Pix" });
    expect((await installments())[0]).toMatchObject({ status: "Parcial", received_amount: "200.00", difference_amount: "-300.00", paid_at: "2026-02-01 10:00:00" });
    await pay(first.id, { received_amount: "300", paid_at: "2026-02-02" });
    expect((await installments())[0]).toMatchObject({ status: "Recebido", received_amount: "500.00" });
    await pay(second.id, { received_amount: "600", paid_at: "2026-03-01" });
    expect((await installments())[1].status).toBe("Divergente");

    expect(await summary()).toMatchObject({
      expected_amount_total: "1500.00", received_amount_total: "1100.00", open_amount_total: "500.00", difference_amount_total: "-400.00",
    });
    expect((await admin.get("/api/commissions?only_divergent=1")).body.data).toHaveLength(1);
    const record = (await admin.get(`/api/leads/${leadId}`)).body;
    expect(record.interactions.filter((i: any) => i.subject === "Baixa de comissão")[0].description).toBe(
      "Baixa de comissão registrada. Recebido: R$ 600,00. Esperado: R$ 500,00.",
    );
  });

  it("duas baixas sobre a mesma visão: a segunda recebe conflito e entra depois de atualizar (G34)", async () => {
    const third = (await installments())[2];
    const seen = await naParcela(t.owner, third.id);
    const results = await Promise.all([1, 2].map((n) =>
      admin.post(`/api/commissions/${third.id}/payment`, { ...seen, operation_key: `${seen.operation_key}-${n}`, received_amount: "50", paid_at: "2026-03-02" })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    await pay(third.id, { received_amount: "50", paid_at: "2026-03-02" });
    expect((await installments())[2]).toMatchObject({ received_amount: "100.00", status: "Parcial" });
  });

  it("recalcular exige permissão estrita e preserva o que já foi recebido", async () => {
    const staff = await t.login({ email: "semrecalculo@example.test", permissions: { green_crm_view_commissions: "1" } });
    const denied = await recalculate(staff);
    expect(denied.status).toBe(403);
    expect(denied.body.message).toBe("Sem permissão para recalcular comissões.");

    const before = await installments();
    const res = await recalculate();
    expect(res.body.message).toBe("1 parcela(s) recalculada(s). Parcelas já recebidas foram preservadas. 2 já recebida(s) ou estornada(s) mantida(s) sem duplicar.");
    // Nada é recriado ao lado das recebidas: a agenda continua com as mesmas três linhas (D-007 corrigida).
    expect(await installments()).toEqual(before);
    await recalculate();
    expect(await installments()).toEqual(before);
    expect((await summary()).expected_amount_total).toBe("1500.00");
  });

  it("ajuste manual, estorno e cancelamento fecham com os totais", async () => {
    expect((await admin.post("/api/commissions/adjustment", { sale_id: saleId, amount: "-100" })).body.message).toBe("A justificativa do ajuste é obrigatória.");
    const adjustment = (await admin.post("/api/commissions/adjustment", { sale_id: saleId, amount: "-100", notes: "desconto", due_month: "4", due_year: "2026", ...(await naAgenda(t.owner, saleId)) })).body.id;
    const rows = await installments();
    expect(rows.find((i) => i.id === adjustment)).toMatchObject({ commission_type: "ajuste", expected_amount: "-100.00", due_date: "2026-04-10", installment_label: "Ajuste manual", installment_no: 4 });

    const act = async (id: number, action: string, body: Record<string, unknown> = {}) => admin.post(`/api/commissions/${id}/${action}`, { ...body, ...(await naParcela(t.owner, id)) });
    expect((await act(rows[1].id, "cancel")).body.message).toContain("não pode ser cancelada");
    expect((await admin.post(`/api/commissions/${rows[0].id}/reverse`, {})).body.message).toBe("Informe a justificativa do estorno.");
    await act(rows[0].id, "reverse", { notes: "cancelamento do cliente" });
    // Cancelar a parcial encerra o saldo de 400: os 100 recebidos continuam contando.
    expect((await act(rows[2].id, "cancel")).status).toBe(200);
    expect((await admin.post("/api/commissions/999999/cancel")).status).toBe(404);

    // Contam: Divergente 500/600, parcial cancelada 100/100 e ajuste -100/0.
    expect(await summary()).toMatchObject({ expected_amount_total: "500.00", received_amount_total: "700.00", open_amount_total: "-100.00", difference_amount_total: "200.00" });
  });

  it("geração manual mantém o que já foi recebido ou estornado e acrescenta o bônus", async () => {
    expect((await admin.post("/api/commissions/generate", { sale_id: saleId, schedule: [] })).body.message).toBe("Informe a venda e ao menos uma parcela.");
    const res = await admin.post("/api/commissions/generate", {
      sale_id: saleId,
      schedule: [{ installment_no: 1, commission_rate: "1", expected_amount: "1.000,00", due_month: 5, due_year: 2026, commission_type: "comissao" }],
      bonus_amount: "150,00",
    });
    expect(res.body.message).toBe("1 parcela(s) gerada(s). 1 já recebida(s) ou estornada(s) mantida(s) sem duplicar.");
    const rows = await installments();
    // Ajuste lançado à mão não é descartado pela nova agenda.
    expect(rows.find((i) => i.commission_type === "ajuste")!.status).toBe("Previsto");
    expect((await summary("&commission_type=bonus")).bonus_expected_total).toBe("150.00");
  });
});
