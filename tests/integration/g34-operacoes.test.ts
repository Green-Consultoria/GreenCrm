/** G34 · baixa, ajuste, estorno e recálculo com chave e versão; impacto antes de cancelar a venda. */
import { randomUUID } from "node:crypto";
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
  grade = (await admin.post("/api/grades", { name: "Grade G34" })).body.id;
  const version = (await admin.post("/api/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2020-01-01" })).body.id;
  await admin.post("/api/grade-rules", {
    grade_version_id: version, operator_id: amil,
    installments: [0, 1, 2].map((offset) => ({ installment_no: offset + 1, commission_rate: "0,1", due_offset_months: offset })),
  });
});
afterAll(async () => t.close());

/** Venda de hoje em três parcelas de R$ 100: nenhuma vence antes do dia 10 do mês corrente. */
const sell = async (date = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10)) => {
  const res = await admin.post("/api/sales", { quick_client_name: `Cliente ${randomUUID()}`, operator_id: amil, sale_value: "1000,00", sale_date: date, commission_grade_id: grade });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const rows = async (sale: number) =>
  ((await admin.get(`/api/commissions?sale_id=${sale}`)).body.data as any[]).sort((a, b) => a.installment_no - b.installment_no || a.id - b.id);
const payment = { received_amount: "40,00", paid_at: "2026-03-10" };

describe("G34 · chave e versão", () => {
  it("repetir a mesma chave não soma de novo, mesmo ao mesmo tempo", async () => {
    const [first] = await rows(await sell());
    const body = { ...payment, ...(await naParcela(t.owner, first.id)) };
    const together = await Promise.all([1, 2, 3].map(() => admin.post(`/api/commissions/${first.id}/payment`, body)));
    expect(together.map((r) => [r.status, r.body.message])).toEqual(Array(3).fill([200, "Baixa registrada."]));
    expect((await admin.post(`/api/commissions/${first.id}/payment`, body)).status).toBe(200);
    expect((await rows(first.sale_id))[0]).toMatchObject({ received_amount: "40.00", status: "Parcial" });
    expect((await t.owner.one("select count(*)::int as n from green.audit_logs where entity_type='commission' and entity_id=$1 and action='commission_paid'", [first.id]))!.n).toBe(1);
  });

  it("versão antiga gera conflito; sem identificação não há operação", async () => {
    const [first] = await rows(await sell());
    const seen = await naParcela(t.owner, first.id);
    expect((await admin.post(`/api/commissions/${first.id}/payment`, { ...payment, ...seen })).status).toBe(200);
    const stale = await admin.post(`/api/commissions/${first.id}/payment`, { ...payment, ...seen, operation_key: randomUUID() });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toContain('já constam R$ 40,00 recebidos e a situação é "Parcial"');
    for (const body of [{ ...payment }, { ...payment, version: seen.version }, { ...payment, operation_key: randomUUID() }]) {
      expect((await admin.post(`/api/commissions/${first.id}/payment`, body)).status).toBe(422);
    }
    expect((await admin.post(`/api/commissions/${first.id}/reverse`, { notes: "x", ...seen, operation_key: randomUUID() })).status).toBe(409);
    expect((await rows(first.sale_id))[0].received_amount).toBe("40.00");
  });

  it("operação recusada não queima a chave; chave usada não serve para outra coisa", async () => {
    const [first, second] = await rows(await sell());
    const key = randomUUID();
    expect((await admin.post(`/api/commissions/${first.id}/payment`, { ...payment, operation_key: key, version: 99 })).status).toBe(409);
    expect((await admin.post(`/api/commissions/${first.id}/payment`, { ...payment, operation_key: key, version: first.version })).status).toBe(200);
    const other = await admin.post(`/api/commissions/${second.id}/payment`, { ...payment, operation_key: key, version: second.version });
    expect(other.status).toBe(409);
    expect(other.body.message).toContain("já foi usada em outra operação");
    expect((await rows(first.sale_id))[1].received_amount).toBe("0.00");
  });

  it("estorno, cancelamento de parcela, ajuste e recálculo também são feitos uma vez", async () => {
    const sale = await sell();
    const [first, second] = await rows(sale);
    const reverse = { notes: "devolvido", ...(await naParcela(t.owner, first.id)) };
    const cancel = await naParcela(t.owner, second.id);
    for (const attempt of [1, 2]) {
      expect([attempt, (await admin.post(`/api/commissions/${first.id}/reverse`, reverse)).status]).toEqual([attempt, 200]);
      expect([attempt, (await admin.post(`/api/commissions/${second.id}/cancel`, cancel)).status]).toEqual([attempt, 200]);
    }
    const adjustment = { sale_id: sale, amount: "-10,00", notes: "desconto", ...(await naAgenda(t.owner, sale)) };
    const made = [await admin.post("/api/commissions/adjustment", adjustment), await admin.post("/api/commissions/adjustment", adjustment)];
    expect(made[1]!.body.id).toBe(made[0]!.body.id);
    expect((await rows(sale)).filter((r) => r.commission_type === "ajuste")).toHaveLength(1);

    const recalc = await naAgenda(t.owner, sale);
    const results = [await admin.post(`/api/sales/${sale}/recalculate`, recalc), await admin.post(`/api/sales/${sale}/recalculate`, recalc)];
    expect(results[1]!.body.message).toBe(results[0]!.body.message);
  });

  it("recalcular sobre uma agenda que mudou gera conflito", async () => {
    const sale = await sell();
    const seen = await naAgenda(t.owner, sale);
    const [first] = await rows(sale);
    await admin.post(`/api/commissions/${first.id}/payment`, { ...payment, ...(await naParcela(t.owner, first.id)) });
    const res = await admin.post(`/api/sales/${sale}/recalculate`, seen);
    expect(res.status).toBe(409);
    // A lista de vendas já traz a situação atual.
    const listed = (await admin.get(`/api/sales?id=${sale}`)).body.data[0].agenda_version;
    expect((await admin.post(`/api/sales/${sale}/recalculate`, { operation_key: randomUUID(), agenda_version: listed })).status).toBe(200);
  });
});

describe("G34 · impacto do cancelamento", () => {
  it("mostra o que será encerrado, sem gravar, e o cancelamento faz exatamente isso sem apagar o recebido", async () => {
    const sale = await sell();
    const [overdue, partial] = await rows(sale);
    await t.owner.query("update green.commission_installments set due_date=current_date - 1 where id=$1", [overdue.id]);
    await admin.post(`/api/commissions/${partial.id}/payment`, { ...payment, ...(await naParcela(t.owner, partial.id)) });
    const before = await rows(sale);

    const impact = (await admin.get(`/api/sales/${sale}/cancel-impact`)).body;
    expect(impact).toEqual({
      renewal_tasks: 0,
      commissions: { future: { count: 2, amount: "160.00" }, overdue: { count: 1, amount: "100.00" }, received: "40.00" },
    });
    expect(await rows(sale)).toEqual(before);

    expect((await admin.post(`/api/sales/${sale}/cancel`)).body.message).toBe("Venda cancelada com sucesso. 2 parcela(s) futura(s) cancelada(s). 1 vencida(s) em aberto mantida(s) para conferência.");
    const after = await rows(sale);
    expect(after.map((r) => [r.status, r.received_amount])).toEqual([["Previsto", "0.00"], ["Cancelado", "40.00"], ["Cancelado", "0.00"]]);
    expect((await admin.get(`/api/commissions/summary?sale_id=${sale}`)).body.data).toMatchObject({ received_amount_total: "40.00", open_amount_total: "100.00" });
  });

  it("quem não vê comissões recebe o impacto sem valores", async () => {
    const sale = await sell();
    const seller = await t.login({ email: "vendedor@example.test", permissions: { green_crm_view: "1", green_crm_manage_sales: "1" } });
    const res = await seller.get(`/api/sales/${sale}/cancel-impact`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ renewal_tasks: 0, commissions: null });
  });
});
