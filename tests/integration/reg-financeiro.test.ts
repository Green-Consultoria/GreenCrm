/** Regressão das correções D-007 (recálculo), D-008 (cancelamento) e D-016 (painel e ROI). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { naAgenda, naParcela } from "../support/financeiro";

let t: TestApp;
let admin: Session;
let amil: number;
let bradesco: number;
let gradeId: number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  const operators = (await admin.get("/api/lookups")).body.operators;
  amil = operators.find((o: any) => o.name === "AMIL").id;
  bradesco = operators.find((o: any) => o.name === "BRADESCO").id;
  gradeId = (await admin.post("/api/grades", { name: "Regressão", partner_name: "Parceiro R" })).body.id;
  const versionId = (await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "V" })).body.id;
  for (const operator_id of [amil, bradesco]) {
    await admin.post("/api/grade-rules", {
      grade_version_id: versionId, operator_id,
      installments: [1, 2, 3].map((n) => ({ installment_no: n, commission_rate: "1", due_offset_months: n - 1 })),
    });
  }
});
afterAll(async () => t.close());

/** Data civil a N meses de hoje, no dia 1: a parcela vence no dia 10 do mês. */
const monthsFromNow = async (months: number) =>
  (await t.owner.one("select (date_trunc('month', current_date) + make_interval(months => $1::int))::date::text as d", [months]))!.d as string;

async function newSale(name: string, { date, value = "1000", operator = amil }: { date?: string; value?: string; operator?: number } = {}) {
  const leadId = (await admin.post("/api/leads", { name })).body.id as number;
  const clientId = (await admin.get(`/api/leads/${leadId}`)).body.lead.client_id as number;
  const input = { lead_id: leadId, client_id: clientId, sale_date: date ?? (await monthsFromNow(2)), sale_value: value, operator_id: operator, commission_grade_id: gradeId };
  const response = await admin.post("/api/sales", input);
  expect(response.status).toBe(200);
  return { id: response.body.id as number, leadId, clientId, input: { ...input, id: response.body.id as number } };
}
const rows = async (saleId: number): Promise<any[]> =>
  (await admin.get(`/api/commissions?sale_id=${saleId}`)).body.data.sort((a: any, b: any) => a.installment_no - b.installment_no || a.id - b.id);
const summary = async (query: string) => (await admin.get(`/api/commissions/summary?${query}`)).body.data;
const act = async (id: number, action: string, body: Record<string, unknown> = {}) => admin.post(`/api/commissions/${id}/${action}`, { ...body, ...(await naParcela(t.owner, id)) });
const pay = (id: number, amount: string) => act(id, "payment", { received_amount: amount, paid_at: "2026-03-02T10:00", payment_method: "Pix", notes: "baixa" });
const recalculate = async (saleId: number) => admin.post(`/api/sales/${saleId}/recalculate`, await naAgenda(t.owner, saleId));
const view = (list: any[]) => list.map((r) => [r.installment_no, r.status, r.expected_amount, r.received_amount]);

describe("D-007 · recálculo concilia a agenda sem duplicar", () => {
  it("mantém a recebida, atualiza parcial e aberta no lugar, e repetir não muda nada", async () => {
    const sale = await newSale("Recalculo Valor");
    const [first, second] = await rows(sale.id);
    await pay(first.id, "1000");
    await pay(second.id, "400");

    const edited = await admin.post("/api/sales", { ...sale.input, sale_value: "2000" });
    expect(edited.body.message).toBe("Venda salva com sucesso. O valor da venda mudou: use Recalcular comissão para atualizar as parcelas.");
    const result = await recalculate(sale.id);
    expect(result.body.message).toContain("1 já recebida(s) ou estornada(s) mantida(s) sem duplicar.");
    expect(result.body.message).toContain("O novo cálculo difere em R$ 1.000,00");

    const after = await rows(sale.id);
    expect(view(after)).toEqual([
      [1, "Recebido", "1000.00", "1000.00"],
      [2, "Parcial", "2000.00", "400.00"],
      [3, "Previsto", "2000.00", "0.00"],
    ]);
    expect(after[1]).toMatchObject({ id: second.id, paid_at: "2026-03-02 10:00:00", payment_method: "Pix", notes: "baixa" });
    expect(await summary(`sale_id=${sale.id}`)).toMatchObject({ expected_amount_total: "5000.00", received_amount_total: "1400.00", open_amount_total: "3600.00" });

    await Promise.all([recalculate(sale.id), recalculate(sale.id)]);
    expect(await rows(sale.id)).toEqual(after);
    expect((await t.owner.one("select count(*) as n from green.commission_installments where sale_id=$1", [sale.id]))!.n).toBe(3);
  });

  it("parcial que passa a cobrir o novo valor vira recebida ou divergente", async () => {
    const sale = await newSale("Recalculo Menor");
    const [first, second] = await rows(sale.id);
    await pay(first.id, "300");
    await pay(second.id, "600");
    await admin.post("/api/sales", { ...sale.input, sale_value: "300" });
    await recalculate(sale.id);
    expect(view(await rows(sale.id))).toEqual([
      [1, "Recebido", "300.00", "300.00"],
      [2, "Divergente", "300.00", "600.00"],
      [3, "Previsto", "300.00", "0.00"],
    ]);
  });

  it("estornada não volta e a agenda menor cancela só o saldo que sobrou", async () => {
    const sale = await newSale("Recalculo Agenda");
    const [first, , third] = await rows(sale.id);
    await pay(first.id, "1000");
    await act(first.id, "reverse", { notes: "estorno da operadora" });
    await pay(third.id, "250");
    const generated = await admin.post("/api/commissions/generate", {
      sale_id: sale.id,
      schedule: [1, 2].map((n) => ({ installment_no: n, commission_rate: "1", expected_amount: "1000", due_month: 1, due_year: 2031, commission_type: "comissao" })),
    });
    expect(generated.body.message).toBe("1 parcela(s) gerada(s). 1 já recebida(s) ou estornada(s) mantida(s) sem duplicar. 1 parcela(s) em aberto fora da nova agenda cancelada(s).");
    expect(view(await rows(sale.id))).toEqual([
      [1, "Estornado", "1000.00", "1000.00"],
      [2, "Previsto", "1000.00", "0.00"],
      [3, "Cancelado", "1000.00", "250.00"],
    ]);
    // Estornada não conta; a cancelada conta só os 250 que entraram.
    expect(await summary(`sale_id=${sale.id}`)).toMatchObject({ expected_amount_total: "1250.00", received_amount_total: "250.00", open_amount_total: "1000.00", difference_amount_total: "-1000.00" });
  });

  it("repara duplicatas deixadas pelo recálculo antigo", async () => {
    const sale = await newSale("Recalculo Legado");
    const [first] = await rows(sale.id);
    await pay(first.id, "1000");
    // Como o PHP fazia: outra parcela 1 prevista ao lado da recebida.
    await t.owner.query("insert into green.commission_installments (sale_id, installment_no, commission_type, due_month, due_year, due_date, expected_amount) values ($1,1,'comissao',1,2031,'2031-01-10',1000)", [sale.id]);
    expect((await summary(`sale_id=${sale.id}`)).expected_amount_total).toBe("4000.00");
    await recalculate(sale.id);
    expect((await summary(`sale_id=${sale.id}`)).expected_amount_total).toBe("3000.00");
  });
});

describe("D-008 · cancelar a venda encerra o saldo futuro", () => {
  it("cancela as futuras, mantém vencida e recebido, não estorna e é idempotente", async () => {
    // Venda de dois meses atrás: parcela 1 vencida; 2 e 3 recebem datas futuras abaixo.
    const sale = await newSale("Cancelamento", { date: await monthsFromNow(-2) });
    const [overdue, partial, open] = await rows(sale.id);
    await t.owner.query("update green.commission_installments set due_date=current_date + 30 where id = any($1::int[])", [[partial.id, open.id]]);
    await pay(partial.id, "400");

    const cancelled = await admin.post(`/api/sales/${sale.id}/cancel`);
    expect(cancelled.body.message).toBe("Venda cancelada com sucesso. 2 parcela(s) futura(s) cancelada(s). 1 vencida(s) em aberto mantida(s) para conferência.");
    const after = await rows(sale.id);
    expect(view(after)).toEqual([
      [1, "Previsto", "1000.00", "0.00"],
      [2, "Cancelado", "1000.00", "400.00"],
      [3, "Cancelado", "1000.00", "0.00"],
    ]);
    expect(after[1]).toMatchObject({ paid_at: "2026-03-02 10:00:00", payment_method: "Pix" });
    expect(after.some((r) => r.commission_type === "estorno" || r.status === "Estornado")).toBe(false);
    expect(await summary(`sale_id=${sale.id}`)).toMatchObject({ expected_amount_total: "1400.00", received_amount_total: "400.00", open_amount_total: "1000.00", overdue_amount_total: "1000.00" });

    expect((await admin.post(`/api/sales/${sale.id}/cancel`)).body.message).toBe("Venda cancelada com sucesso. 1 vencida(s) em aberto mantida(s) para conferência.");
    expect(await rows(sale.id)).toEqual(after);
    expect((await pay(open.id, "1")).status).toBe(400);
    expect((await recalculate(sale.id)).body.message).toContain("cancelada ou estornada");
    const audit = await t.owner.one("select count(*)::int as n from green.audit_logs where entity_type='sale' and entity_id=$1 and action='commissions_cancelled_with_sale'", [sale.id]);
    expect(audit!.n).toBe(1);
    expect(overdue.id).toBeGreaterThan(0);
  });

  it("vale também quando a situação muda pela edição; reativar não traz as parcelas de volta sozinho", async () => {
    const sale = await newSale("Estorno pela edição");
    const saved = await admin.post("/api/sales", { ...sale.input, status: "Estornada" });
    expect(saved.body.message).toBe("Venda salva com sucesso. 3 parcela(s) futura(s) cancelada(s).");
    // Um ajuste lançado depois é uma operação explícita e continua valendo nas próximas edições.
    await admin.post("/api/commissions/adjustment", { sale_id: sale.id, amount: "-50", notes: "devolução combinada", ...(await naAgenda(t.owner, sale.id)) });
    expect((await admin.post("/api/sales", { ...sale.input, status: "Estornada", notes: "x" })).body.message).toBe("Venda salva com sucesso.");
    expect((await rows(sale.id)).filter((r) => r.commission_type === "ajuste")[0].status).toBe("Previsto");

    const back = await admin.post("/api/sales", { ...sale.input, status: "Vendida" });
    expect(back.body.message).toContain("Venda reativada");
    expect((await rows(sale.id)).filter((r) => r.commission_type === "comissao").map((r) => r.status)).toEqual(["Cancelado", "Cancelado", "Cancelado"]);
    await recalculate(sale.id);
    expect((await rows(sale.id)).filter((r) => r.status === "Previsto" && r.commission_type === "comissao")).toHaveLength(3);
  });

  it("baixa sem observação não apaga a observação já registrada", async () => {
    const sale = await newSale("Observação");
    const [first] = await rows(sale.id);
    await pay(first.id, "100");
    await act(first.id, "payment", { received_amount: "100", paid_at: "2026-03-03" });
    expect((await rows(sale.id))[0]).toMatchObject({ notes: "baixa", payment_method: "Pix", received_amount: "200.00" });
  });
});

describe("D-016 · painel e ROI conciliam com os registros", () => {
  const dashboard = async (query = "") => (await admin.get(`/api/dashboard?${query}`)).body;
  const sum = (list: any[], key: string) => list.reduce((s, r) => s + Math.round(Number(r[key]) * 100), 0) / 100;

  it("cartões, quadros de comissão e tela de comissões somam o mesmo em cada filtro", async () => {
    const other = await newSale("Outra Operadora", { operator: bradesco, value: "500" });
    const [first] = await rows(other.id);
    await pay(first.id, "700");

    for (const query of ["", `operator_id=${bradesco}`, `operator_id=${amil}`, "temperature=quente", `date_from=${await monthsFromNow(2)}&date_to=2035-12-31`]) {
      const { data, blocks } = await dashboard(query);
      for (const name of ["commission_by_competence", "commission_by_partner", "commission_by_operator"]) {
        const block = blocks[name];
        expect([query, name, sum(block, "expected_amount")]).toEqual([query, name, Number(data.commission_expected)]);
        expect([query, name, sum(block, "received_amount")]).toEqual([query, name, Number(data.commission_received)]);
        expect([query, name, sum(block, "open_amount")]).toEqual([query, name, Number(data.commission_open)]);
      }
      expect(Math.round((Number(data.commission_received) - Number(data.commission_expected)) * 100) / 100).toBe(Number(data.commission_difference));
      // A tela de comissões, com o mesmo operador, mostra os mesmos totais.
      if (query.startsWith("operator_id")) {
        const totals = await summary(query);
        expect([totals.expected_amount_total, totals.received_amount_total, totals.open_amount_total, totals.overdue_amount_total]).toEqual(
          [data.commission_expected, data.commission_received, data.commission_open, data.commission_overdue]);
      }
    }
    expect((await dashboard(`operator_id=${bradesco}`)).blocks.commission_by_operator.map((r: any) => r.label)).toEqual(["BRADESCO"]);
    expect((await dashboard("temperature=quente")).data.commission_expected).toBe("0.00");
    // Somando a lista, linha a linha, chega-se ao cartão de recebido.
    const list = (await admin.get("/api/commissions?tamanho=100")).body;
    expect(list.data).toHaveLength(list.total);
    const all = list.data.filter((r: any) => r.status !== "Estornado");
    expect(sum(all, "received_amount")).toBe(Number((await dashboard()).data.commission_received));
  });

  it("a conversão conta leads que viraram venda e nunca passa de 100%", async () => {
    const { data } = await dashboard();
    const converted = await t.owner.one(`select count(*)::int as n from green.leads l where not l.deleted and exists
      (select 1 from green.sales s where s.lead_id=l.id and not s.deleted and s.status not in ('Cancelada','Estornada'))`);
    expect(data.conversion_rate).toBe(Math.round((converted!.n / data.total_leads) * 10000) / 100);
    expect(data.conversion_rate).toBeLessThanOrEqual(100);
  });

  it("tarefas: cartão e lista usam o mesmo recorte, inclusive tarefa sem lead", async () => {
    await admin.post("/api/tasks", { title: "Sem lead atrasada", due_date: "2026-01-02" });
    const lead = (await newSale("Dono da tarefa")).leadId;
    await admin.post("/api/tasks", { lead_id: lead, title: "Com lead atrasada", due_date: "2026-01-03" });
    const all = await dashboard();
    expect(all.data.overdue_tasks).toBe(all.blocks.overdue_tasks.length);
    expect(all.blocks.overdue_tasks.map((r: any) => r.title)).toContain("Sem lead atrasada");
    // Filtro que depende do lead exclui a tarefa sem lead dos dois.
    const filtered = await dashboard(`operator_id=${amil}`);
    expect(filtered.data.overdue_tasks).toBe(filtered.blocks.overdue_tasks.length);
    expect((await dashboard("date_from=2026-01-03&date_to=2026-01-03")).blocks.overdue_tasks.map((r: any) => r.title)).toEqual(["Com lead atrasada"]);
  });

  it("competências além das 12 mais recentes aparecem somadas", async () => {
    const sale = await newSale("Muitas competências");
    await admin.post("/api/commissions/generate", {
      sale_id: sale.id,
      schedule: Array.from({ length: 15 }, (_, i) => ({ installment_no: i + 1, expected_amount: "10", due_month: (i % 12) + 1, due_year: 2040 + Math.floor(i / 12) })),
    });
    const { data, blocks } = await dashboard();
    expect(blocks.commission_by_competence).toHaveLength(13);
    expect(blocks.commission_by_competence[12]).toMatchObject({ due_year: 0 });
    expect(sum(blocks.commission_by_competence, "expected_amount")).toBe(Number(data.commission_expected));
  });

  it("ROI ignora o saldo cancelado e a campanha mostra o que está nos registros", async () => {
    const sale = await newSale("Lead de campanha");
    await t.owner.query("update green.leads set campaign_id='CAMP-9' where id=$1", [sale.leadId]);
    const campaign = (await admin.post("/api/ads/campaign", { name: "Nove", external_id: "CAMP-9", sales_count: "7", spend: "100" })).body.id;
    const [first, second] = await rows(sale.id);
    await pay(first.id, "1000");
    await act(second.id, "cancel");

    const roi = (await admin.get("/api/ads/roi")).body.data.find((r: any) => r.sale_id === sale.id);
    expect(roi).toMatchObject({ expected_commission: "2000.00", received_commission: "1000.00" });
    const listed = (await admin.get("/api/ads/campaign")).body.data.find((r: any) => r.id === campaign);
    expect(listed).toMatchObject({ sales_count: 7, record_sales: 1, record_commission: "2000.00" });
  });
});
