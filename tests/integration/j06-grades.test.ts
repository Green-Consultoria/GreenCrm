import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let amil: number;
let bradesco: number;
let gradeId: number;
let versionA: number;
beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  const lookups = (await admin.get("/api/lookups")).body;
  amil = lookups.operators.find((o: any) => o.name === "AMIL").id;
  bradesco = lookups.operators.find((o: any) => o.name === "BRADESCO").id;
  gradeId = (await admin.post("/api/grades", { name: "Grade Teste", partner_name: "Parceiro" })).body.id;
  versionA = (await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "A", valid_from: "2026-01-01", valid_until: "2026-06-30" })).body.id;
});
afterAll(async () => t.close());

const rule = (versionId: number, extra: Record<string, unknown>, rates: string[]) =>
  admin.post("/api/grade-rules", {
    grade_version_id: versionId, ...extra,
    installments: rates.map((commission_rate, i) => ({ installment_no: i + 1, installment_label: `${i + 1}ª`, commission_rate, due_offset_months: i })),
  });

const sell = async (saleDate: string, extra: Record<string, unknown> = {}) => {
  const res = await admin.post("/api/sales", {
    quick_client_name: `Cliente ${saleDate} ${Math.random()}`, sale_date: saleDate, sale_value: "1000", operator_id: amil, commission_grade_id: gradeId, ...extra,
  });
  expect(res.status).toBe(200);
  const sale = (await admin.get(`/api/sales/form?id=${res.body.id}`)).body.sale;
  const installments = (await admin.get(`/api/sales/${res.body.id}/commissions`)).body.installments;
  return { id: res.body.id as number, message: res.body.message as string, sale, installments: installments.sort((a: any, b: any) => a.installment_no - b.installment_no) };
};

describe("J06 · grades, vigência e regras", () => {
  let firstSale: Awaited<ReturnType<typeof sell>>;
  let versionB = 0;

  it("gerenciar exige a flag estrita; ver pede a permissão de ver comissões", async () => {
    expect((await (await t.login({ email: "semvalores@example.test", permissions: {} })).get("/api/grades")).status).toBe(403);
    const staff = await t.login({ email: "semflag@example.test", permissions: { green_crm_view_commissions: "1" } });
    expect((await staff.get("/api/grades")).status).toBe(200);
    const denied = await staff.post("/api/grades", { name: "X" });
    expect(denied.status).toBe(403);
    expect(denied.body.message).toBe("Sem permissão para gerenciar grades de comissão.");
    const manager = await t.login({ email: "comflag@example.test", permissions: { green_crm_view_commissions: "1", green_crm_manage_commission_grades: "1" } });
    expect((await manager.post("/api/grades", { name: "Outra" })).status).toBe(200);
  });

  it("sem regra compatível a venda é registrada e identificada", async () => {
    const result = await sell("2026-02-10");
    expect(result.message).toBe("Venda salva, mas nenhuma regra de comissão encontrada para esta venda. Configure manualmente.");
    expect(result.sale).toMatchObject({ commission_status: "comissao_nao_configurada", commission_grade_id: gradeId, commission_grade_version_id: versionA });
    expect(result.installments).toEqual([]);
  });

  it("sem versão vigente na data", async () => {
    const result = await sell("2025-12-31");
    expect(result.message).toContain("nenhuma versão da grade vigente");
    expect(result.sale).toMatchObject({ commission_status: "comissao_nao_configurada", commission_grade_version_id: null });
  });

  it("aplica operadora+plano > operadora+tipo > operadora > nome, pelo menor ID", async () => {
    const planId = (await admin.post("/api/settings/plans", { name: "Plano Ouro", operator_id: amil })).body.id;
    await t.owner.query("update green.plans set product_type='PME' where id=$1", [planId]);
    await rule(versionA, { operator_id: amil }, ["0,125"]);
    await rule(versionA, { operator_id: amil }, ["0,9"]);
    await rule(versionA, { operator_id: amil, product_type: "pme" }, ["0,3"]);
    await rule(versionA, { operator_name_text: "Bradesco Saúde" }, ["0,7"]);

    firstSale = await sell("2026-01-31");
    expect(firstSale.installments.map((i: any) => i.expected_amount)).toEqual(["125.00"]);
    expect(firstSale.sale).toMatchObject({ commission_status: "comissao_gerada", total_commission_multiplier: "0.1250", commission_grade_version_id: versionA });

    expect((await sell("2026-03-01", { plan_id: planId })).installments[0].expected_amount).toBe("300.00");
    await rule(versionA, { operator_id: amil, plan_id: planId }, ["1,0", "0,5"]);
    const byPlan = await sell("2026-01-31", { plan_id: planId });
    expect(byPlan.message).toBe("Venda salva. 2 parcela(s) de comissão gerada(s) (multiplicador 1,5).");
    // 31/01 + 1 mês transborda para março, como no PHP.
    expect(byPlan.installments.map((i: any) => [i.due_month, i.due_year, i.due_date, i.expected_amount])).toEqual([
      [1, 2026, "2026-01-10", "1000.00"],
      [3, 2026, "2026-03-10", "500.00"],
    ]);
    expect((await sell("2026-03-01", { operator_id: bradesco })).installments[0].expected_amount).toBe("700.00");

    const audit = await t.owner.one("select new_data from green.audit_logs where entity_type='sale' and entity_id=$1 and action='commission_generated_from_grade'", [byPlan.id]);
    expect(JSON.parse(audit!.new_data)).toMatchObject({ grade_version_id: versionA, rule_id: expect.any(Number) });
  });

  it("duplica a versão e usa a nova somente a partir da vigência, sem alterar vendas anteriores", async () => {
    versionB = (await admin.post(`/api/grade-versions/${versionA}/duplicate`, {})).body.id;
    const copy = (await admin.get(`/api/grade-versions/${versionB}`)).body;
    const original = (await admin.get(`/api/grade-versions/${versionA}`)).body;
    expect(copy.version).toMatchObject({ version_name: "A (cópia)", status: "Ativa" });
    expect(copy.rules).toHaveLength(original.rules.length);
    await admin.post("/api/grade-versions", { id: versionB, grade_id: gradeId, version_name: "B", valid_from: "2026-07-01" });
    const generic = copy.rules.find((r: any) => r.operator_id === amil && !r.product_type && !r.plan_id);
    await admin.post("/api/grade-rules", { id: generic.id, grade_version_id: versionB, operator_id: amil, installments: [{ commission_rate: "2" }] });

    expect((await sell("2026-06-30")).sale.commission_grade_version_id).toBe(versionA);
    const after = await sell("2026-07-01");
    expect(after.sale.commission_grade_version_id).toBe(versionB);
    expect(after.installments[0].expected_amount).toBe("2000.00");

    const kept = (await admin.get(`/api/sales/${firstSale.id}/commissions`)).body;
    expect(kept.sale.commission_grade_version_id).toBe(versionA);
    expect(kept.installments.map((i: any) => i.expected_amount)).toEqual(["125.00"]);
  });

  it("empate de vigência fica com o maior ID e versão sem início perde para versão datada", async () => {
    const preview = async () =>
      (await admin.post("/api/sales/preview-commission", { commission_grade_id: gradeId, sale_value: "100", sale_date: "2026-08-01", operator_id: amil })).body;
    await admin.post("/api/grade-versions", { grade_id: gradeId, version_name: "Sem início" });
    expect((await preview()).version_name).toBe("B");
    const tie = (await admin.post(`/api/grade-versions/${versionB}/duplicate`, { version_name: "B2" })).body.id;
    expect(await preview()).toMatchObject({ status: "ok", version_name: "B2", message: "1 parcela(s) prevista(s)." });
    await admin.post(`/api/grade-versions/${tie}/inactivate`);
    expect((await preview()).version_name).toBe("B");
  });

  it("prévia informa no_grade, no_version e no_rule sem gravar", async () => {
    const call = async (body: Record<string, unknown>) => (await admin.post("/api/sales/preview-commission", body)).body;
    expect((await call({})).status).toBe("no_grade");
    const amilOnly = (await admin.post("/api/grades", { name: "Vazia" })).body.id;
    await admin.post("/api/grade-versions", { grade_id: amilOnly, version_name: "V1", valid_from: "2026-01-01" });
    expect((await call({ commission_grade_id: amilOnly, sale_date: "01/01/2020" })).message).toBe("Nenhuma versão da grade vigente em 01/01/2020.");
    expect((await call({ commission_grade_id: amilOnly, sale_value: "1", operator_id: amil })).status).toBe("no_rule");
  });
});
