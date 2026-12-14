/** G32 · grades: simulação sem gravar, versão e regra explicadas, limites de vigência, arredondamento e regra congelada. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { naAgenda } from "../support/financeiro";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
let admin: Session;

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  admin = await t.signIn("admin@example.test");
});
afterAll(async () => t.close());

const newGrade = async (name: string, version: Record<string, unknown> = { valid_from: "2026-01-01" }) => {
  const grade = (await admin.post("/api/grades", { name })).body.id as number;
  const id = (await admin.post("/api/grade-versions", { grade_id: grade, version_name: "A", ...version })).body.id as number;
  return { grade, version: id };
};
const addRule = async (version: number, rates: string[], extra: Record<string, unknown> = {}) => {
  const res = await admin.post("/api/grade-rules", {
    grade_version_id: version, operator_id: s.operator, ...extra,
    installments: rates.map((commission_rate, i) => ({ installment_no: i + 1, installment_label: `${i + 1}ª`, commission_rate, due_offset_months: i })),
  });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const simulate = async (grade: number, body: Record<string, unknown> = {}) =>
  (await admin.post("/api/sales/preview-commission", { commission_grade_id: grade, sale_value: "1000,00", sale_date: "2026-03-10", operator_id: s.operator, ...body })).body;
const sell = async (grade: number, body: Record<string, unknown> = {}) => {
  const res = await admin.post("/api/sales", {
    quick_client_name: `Cliente ${Math.random()}`, operator_id: s.operator, sale_value: "1000,00", sale_date: "2026-03-10", commission_grade_id: grade, ...body,
  });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const agenda = (sale: number) =>
  t.owner.query("select installment_no, due_month, due_year, commission_rate, expected_amount, status from green.commission_installments where sale_id=$1 and not deleted order by installment_no", [sale]);
const count = async () =>
  t.owner.one(
    `select (select count(*)::int from green.sales) as sales, (select count(*)::int from green.commission_installments) as installments,
            (select count(*)::int from green.audit_logs) as audit, (select count(*)::int from green.clients) as clients`,
  );

describe("G32 · limites, empate e arredondamento", () => {
  it("a vigência inclui o primeiro e o último dia; fora dela não há versão", async () => {
    const { grade, version } = await newGrade("Limites", { valid_from: "2026-01-01", valid_until: "2026-06-30" });
    await addRule(version, ["1"]);
    const on = async (sale_date: string) => (await simulate(grade, { sale_date })).status;
    expect([await on("2025-12-31"), await on("2026-01-01"), await on("2026-06-30"), await on("2026-07-01")]).toEqual(["no_version", "ok", "ok", "no_version"]);
  });

  it("sem regra da operadora não inventa comissão", async () => {
    const { grade } = await newGrade("Sem regra");
    expect(await simulate(grade)).toMatchObject({ status: "no_rule", rows: [] });
  });

  it("arredonda meio centavo para cima e a soma é a das parcelas", async () => {
    const { grade, version } = await newGrade("Arredondamento");
    await addRule(version, ["0,5", "0,3333"]);
    const half = await simulate(grade, { sale_value: "100,01" });
    expect(half.rows.map((r: any) => r.expected)).toEqual(["50.01", "33.33"]);
    expect(half.total).toBe("83.34");
    expect((await simulate(grade, { sale_value: "999,99" })).rows[1].expected).toBe("333.30");
    expect((await simulate(grade, { sale_value: "1000,00" })).rows[0].expected).toBe("500.00");
  });

  it("empates e regra de outro plano aparecem como aviso, sem mudar qual vence", async () => {
    const { grade, version } = await newGrade("Empates");
    const plan = (await admin.post("/api/settings/plans", { name: "Plano G32", operator_id: s.operator })).body.id as number;
    await addRule(version, ["0,1"], { plan_id: plan, lives_range_text: "2 a 29 vidas" });
    await addRule(version, ["0,2"]);
    // Sem plano na venda, vale a primeira regra da operadora, que é de um plano: a simulação diz isso.
    const other = await simulate(grade);
    expect(other.rows.map((r: any) => r.expected)).toEqual(["100.00"]);
    expect(other.rule).toMatchObject({ operator: "AMIL", product: "PLANO G32", criterion: "operadora" });
    expect(other.notes).toEqual([
      "2 regras atendem ao mesmo critério: vale a cadastrada primeiro.",
      "A regra aplicada foi cadastrada para outro plano ou tipo de produto: vale por ser a primeira regra da operadora.",
      "A faixa de vidas da regra (2 a 29 vidas) é só descritiva: o cálculo não a confere.",
    ]);
    const exact = await simulate(grade, { plan_id: plan });
    expect(exact.rule.criterion).toBe("operadora e plano");
    expect(exact.notes).toEqual(["A faixa de vidas da regra (2 a 29 vidas) é só descritiva: o cálculo não a confere."]);
    await admin.post(`/api/grade-versions/${version}/duplicate`, { version_name: "B" });
    const tied = await simulate(grade, { plan_id: plan });
    expect(tied.version_name).toBe("B");
    expect(tied.notes[0]).toBe("2 versões ativas vigentes começam na mesma data: vale a cadastrada por último.");
  });

  it("avisa quando o dia não existe no mês e a competência passa adiante", async () => {
    const { grade, version } = await newGrade("Fim de mês");
    await addRule(version, ["1", "0,5", "0,5"]);
    const late = await simulate(grade, { sale_date: "2026-01-31" });
    expect(late.rows.map((r: any) => r.competence)).toEqual(["01/2026", "03/2026", "03/2026"]);
    expect(late.notes).toEqual(["Parcela(s) 2ª: o dia da venda não existe no mês esperado e a competência passa para o mês seguinte, como no sistema anterior."]);
    expect((await simulate(grade, { sale_date: "2026-01-28" })).notes).toEqual([]);
  });

  it("a simulação não grava nada", async () => {
    const { grade, version } = await newGrade("Sem gravar");
    await addRule(version, ["1", "0,5"]);
    const before = await count();
    expect((await simulate(grade)).status).toBe("ok");
    expect(await count()).toEqual(before);
  });
});

describe("G32 · a regra da venda fica congelada", () => {
  it("editar grade, versão ou regra, e depois a venda, não altera as parcelas", async () => {
    const { grade, version } = await newGrade("Congelada");
    const rule = await addRule(version, ["1", "0,5"]);
    const sale = await sell(grade);
    const before = await agenda(sale);
    expect(before.map((r) => r.expected_amount)).toEqual(["1000.00", "500.00"]);

    await admin.post("/api/grade-rules", { id: rule, grade_version_id: version, operator_id: s.operator, installments: [{ commission_rate: "3" }] });
    await admin.post("/api/grade-versions", { id: version, grade_id: grade, version_name: "A renomeada", valid_from: "2026-01-01" });
    await admin.post(`/api/grade-versions/${version}/inactivate`);
    await admin.post(`/api/grades/${grade}/inactivate`);
    const form = (await admin.get(`/api/sales/form?id=${sale}`)).body.sale;
    expect((await admin.post("/api/sales", { ...form, id: sale, notes: "Só uma observação" })).status).toBe(200);

    expect(await agenda(sale)).toEqual(before);
    const record = (await admin.get(`/api/sales/${sale}`)).body;
    expect(record.sale.total_commission_multiplier).toBe("1.5000");
    expect(record.commission_rule).toMatchObject({ grade_name: "Congelada", version_name: "A renomeada", operator_name: "AMIL", removed: false });
  });

  it("recalcular com outra versão vigente avisa a troca", async () => {
    const { grade, version } = await newGrade("Troca");
    await addRule(version, ["1"]);
    const sale = await sell(grade);
    const newer = (await admin.post("/api/grade-versions", { grade_id: grade, version_name: "B", valid_from: "2026-03-01" })).body.id as number;
    await addRule(newer, ["2"]);
    const res = await admin.post(`/api/sales/${sale}/recalculate`, await naAgenda(t.owner, sale));
    expect(res.body.message).toContain('A versão da grade mudou de "A" para "B".');
    expect((await agenda(sale)).map((r) => r.expected_amount)).toEqual(["2000.00"]);
    expect((await admin.get(`/api/sales/${sale}`)).body.commission_rule.version_name).toBe("B");
  });

  it("quem não vê comissões não recebe a regra nem consegue simular", async () => {
    const { grade, version } = await newGrade("Reservada");
    await addRule(version, ["1"]);
    const sale = await sell(grade, { consultant_id: s.id.ana });
    const ana = await t.signIn("ana@example.test");
    const record = await ana.get(`/api/sales/${sale}`);
    expect(record.status).toBe(200);
    expect(record.body.commission_rule).toBeNull();
    expect(JSON.stringify(record.body)).not.toContain("Reservada");
    expect((await ana.post("/api/sales/preview-commission", { commission_grade_id: grade, sale_value: "1", operator_id: s.operator })).status).toBe(403);
  });
});
