/** Jornadas J04 e J09 como descritas no PLANO, de ponta a ponta pela API. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let amil: number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  amil = (await admin.get("/api/lookups")).body.operators.find((o: any) => o.name === "AMIL").id;
});
afterAll(async () => t.close());

const lead = async (name: string, extra: Record<string, unknown> = {}) => (await admin.post("/api/leads", { name, ...extra })).body.id as number;
const record = async (id: number) => (await admin.get(`/api/leads/${id}`)).body;
const tasks = async (query = ""): Promise<any[]> => (await admin.get(`/api/tasks?${query}`)).body.data;
const facts = (task: any) => ({ id: task.id, responsible_id: task.responsible_id, due_date: task.due_date, status: task.status });

describe("J04 · tarefa da ficha e follow-up de reajuste", () => {
  it("têm os mesmos IDs, responsável, datas e estados na lista e na ficha, antes e depois de concluir", async () => {
    const staff = await t.login({ email: "consultora@example.test", permissions: { green_crm_view: "1" } });
    const id = await lead("Tarefas Sintéticas", { renewal_month: 3 });
    const fromRecord = (await admin.post(`/api/leads/${id}/tasks`, { title: "Ligar pela ficha", due_date: "2030-05-10T14:30", responsible_id: staff.id })).body.id;
    const followUp = (await admin.post("/api/renewals/followup", { lead_id: id, due_at: "20/06/2030" })).body.id;

    const same = async (status: Record<number, string>) => {
      const inList = (await tasks(`lead_id=${id}`)).map(facts).sort((a, b) => a.id - b.id);
      const inRecord = (await record(id)).tasks.map(facts).sort((a: any, b: any) => a.id - b.id);
      expect(inRecord).toEqual(inList);
      expect(inList).toEqual([
        { id: fromRecord, responsible_id: staff.id, due_date: "2030-05-10 14:30:00", status: status[fromRecord] },
        { id: followUp, responsible_id: admin.id, due_date: "2030-06-20 09:00:00", status: status[followUp] },
      ]);
    };
    await same({ [fromRecord]: "aberta", [followUp]: "aberta" });

    await admin.post(`/api/tasks/${fromRecord}/complete`); // botão da ficha
    await admin.post(`/api/tasks/${followUp}/status`, { status: "em_andamento" }); // lista de tarefas
    await same({ [fromRecord]: "concluida", [followUp]: "em_andamento" });

    expect((await tasks("status=concluida")).map((x) => x.id)).toEqual([fromRecord]);
    expect((await tasks(`responsible_id=${staff.id}`)).map((x) => x.id)).toEqual([fromRecord]);
    expect((await tasks("status=em_andamento&due_filter=upcoming")).map((x) => x.id)).toEqual([followUp]);
    expect(await tasks("due_filter=overdue")).toEqual([]);
  });
});

describe("J09 · pendência resolvida, anúncio vinculado, painel e ROI sem gasto", () => {
  it("a pendência some ao corrigir o lead e os valores do ROI e do painel se reproduzem pelas parcelas", async () => {
    const id = await lead("Pendências Sintéticas");
    const problems = async () => ((await admin.get("/api/data-quality?tamanho=100")).body.data as any[]).filter((r) => r.type_key === "lead" && r.lead_id === id).map((r) => r.problem);
    expect(await problems()).toEqual(expect.arrayContaining(["sem quantidade de vidas", "sem temperatura", "sem operadora atual", "sem valor pago", "sem proximo follow-up"]));

    const current = (await admin.get(`/api/leads/${id}/form`)).body.data;
    await admin.post("/api/leads", { id, name: "Pendências Sintéticas", status_id: current.status_id, lives_qty: 3, temperature: "quente", current_operator_id: amil, current_plan_name: "S750", renewal_month: 6, current_paid_value: "800,00", next_followup_at: "2030-01-10T09:00" });
    expect(await problems()).toEqual([]);

    // Campanha sem investimento informado; o vínculo no lead é gravado como o processamento do Meta grava.
    const campaign = (await admin.post("/api/ads/campaign", { name: "Sem gasto", external_id: "CAMP-9", status: "active" })).body.id;
    await t.owner.query("update green.leads set campaign_id='CAMP-9' where id=$1", [id]);
    const grade = (await admin.post("/api/grades", { name: "Jornada" })).body.id;
    const version = (await admin.post("/api/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2020-01-01" })).body.id;
    await admin.post("/api/grade-rules", { grade_version_id: version, operator_id: amil, installments: [1, 2].map((n) => ({ installment_no: n, commission_rate: "0,75", due_offset_months: n - 1 })) });
    const sale = (await admin.post("/api/sales", { lead_id: id, client_id: (await record(id)).lead.client_id, sale_date: "2026-04-10", sale_value: "800,00", operator_id: amil, commission_grade_id: grade })).body.id;

    const installments: any[] = (await admin.get(`/api/commissions?sale_id=${sale}`)).body.data;
    const expected = installments.reduce((sum, i) => sum + Number(i.expected_amount), 0).toFixed(2);
    expect(expected).toBe("1200.00");

    const roi = (await admin.get("/api/ads/roi")).body.data;
    expect(roi).toEqual([expect.objectContaining({ sale_id: sale, campaign_id: "CAMP-9", sale_value: "800.00", expected_commission: expected })]);
    expect((await admin.get(`/api/ads/campaign/${campaign}`)).body.data).toMatchObject({ spend: null, roi: null });

    // Como no legado, o período conta a venda pela data dela e a comissão pelo vencimento de cada parcela.
    const april = (await admin.get(`/api/dashboard?operator_id=${amil}&date_from=2026-04-01&date_to=2026-04-30`)).body;
    expect(april.data).toMatchObject({ total_sales: 1, total_sale_value: "800.00", commission_expected: "600.00" });
    const period = (await admin.get(`/api/dashboard?operator_id=${amil}&date_from=2026-04-01&date_to=2026-05-31`)).body;
    expect(period.data).toMatchObject({ total_sales: 1, commission_expected: expected });
    expect((await admin.get("/api/dashboard?date_from=2001-01-01&date_to=2001-01-31")).body.data).toMatchObject({ total_sales: 0, total_sale_value: "0.00", average_ticket: "0.00" });
  });
});
