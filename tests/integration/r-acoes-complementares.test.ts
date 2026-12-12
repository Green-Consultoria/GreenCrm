/** Ações de excluir, inativar, editar e buscar que as jornadas não percorrem. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let amil: number;
let leadId: number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  amil = (await admin.get("/api/lookups")).body.operators.find((o: any) => o.name === "AMIL").id;
  leadId = (await admin.post("/api/leads", { name: "Busca Sintética", phone: "(62) 97777-0001" })).body.id;
});
afterAll(async () => t.close());

const audited = async (entity: string, id: number) =>
  (await t.owner.query("select action from green.audit_logs where entity_type=$1 and entity_id=$2 order by id", [entity, id])).map((r) => r.action);

describe("ações complementares", () => {
  it("R052 · excluir a opção selecionada limpa a seleção da cotação", async () => {
    const quote = (await admin.post("/api/quotes", { lead_id: leadId, operator_id: amil, plan_name: "A", monthly_value: "10,00" })).body.id;
    const option = (await admin.post("/api/quote-options", { quote_id: quote, operator_id: amil, plan_name: "B", monthly_value: "20,00" })).body.id;
    await admin.post(`/api/quote-options/${option}/select`);
    expect((await admin.get(`/api/quotes/${quote}`)).body.quote.selected_option_id).toBe(option);

    expect((await admin.del(`/api/quote-options/${option}`)).body.success).toBe(true);
    const after = (await admin.get(`/api/quotes/${quote}`)).body;
    expect(after.quote.selected_option_id).toBeNull();
    expect(after.options.map((o: any) => o.plan_name)).toEqual(["A"]);
    expect((await admin.del(`/api/quote-options/${option}`)).body.message).toBe("Opcao invalida.");
  });

  it("R071 R080 R082 R083 · editar, inativar e excluir regra; inativar grade, só com a flag estrita", async () => {
    const grade = (await admin.post("/api/grades", { name: "Ciclo" })).body.id;
    const version = (await admin.post("/api/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2020-01-01" })).body.id;
    const rule = (await admin.post("/api/grade-rules", { grade_version_id: version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] })).body.id;
    const preview = async () => (await admin.post("/api/sales/preview-commission", { commission_grade_id: grade, sale_value: "100", sale_date: "2026-01-01", operator_id: amil })).body.status;

    const loaded = (await admin.get(`/api/grade-rules/${rule}`)).body;
    expect(loaded.rule).toMatchObject({ id: rule, operator_id: amil });
    expect(loaded.installments).toMatchObject([{ installment_no: 1, commission_rate: "1.0000" }]);
    expect(await preview()).toBe("ok");

    const viewer = await t.login({ email: "semflag@example.test", permissions: { green_crm_view: "1" } });
    for (const url of [`/api/grades/${grade}/inactivate`, `/api/grade-rules/${rule}/inactivate`]) expect((await viewer.post(url)).status).toBe(403);
    expect((await viewer.del(`/api/grade-rules/${rule}`)).status).toBe(403);

    expect((await admin.post(`/api/grade-rules/${rule}/inactivate`)).body.message).toBe("Regra inativada.");
    expect(await preview()).toBe("no_rule");
    expect((await admin.del(`/api/grade-rules/${rule}`)).body.message).toBe("Regra removida.");
    expect((await admin.get(`/api/grade-versions/${version}`)).body.rules).toEqual([]);
    expect(await audited("commission_rule", rule)).toEqual(expect.arrayContaining(["rule_inactivated", "rule_deleted"]));

    expect((await admin.post(`/api/grades/${grade}/inactivate`)).body.message).toBe("Grade inativada.");
    expect((await admin.get(`/api/grades/${grade}`)).body.grade.status).toBe("Inativa");
    expect(await audited("commission_grade", grade)).toContain("grade_inactivated");
  });

  it("R089 · excluir tarefa é lógico e não repete", async () => {
    const task = (await admin.post("/api/tasks", { lead_id: leadId, title: "Descartável" })).body.id;
    expect((await admin.del(`/api/tasks/${task}`)).body.message).toBe("Tarefa removida.");
    expect((await admin.get("/api/tasks")).body.data).toEqual([]);
    expect((await t.owner.one("select deleted from green.tasks where id=$1", [task]))!.deleted).toBe(true);
    expect((await admin.del(`/api/tasks/${task}`)).body.message).toBe("Tarefa invalida.");
  });

  it("R034 R035 R036 R037 · as buscas de lead e cliente respondem em GET e POST", async () => {
    const byGet = (await admin.get("/api/sales/search-leads?q=Busca")).body;
    const byPost = (await admin.post("/api/sales/search-leads", { q: "Busca" })).body;
    expect(byPost).toEqual(byGet);
    expect(byGet).toMatchObject([{ id: leadId, client_name: "Busca Sintética", phone: "5562977770001" }]);

    const clients = (await admin.post("/api/sales/search-clients", { q: "Busca" })).body;
    expect((await admin.get("/api/sales/search-clients?q=Busca")).body).toEqual(clients);
    expect(clients).toHaveLength(1);
    expect(clients[0].text).toContain("Busca Sintética");
  });
});
