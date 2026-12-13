import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
});
afterAll(async () => t.close());

const lookup = async (kind: "statuses" | "operators", match: string) => {
  const res = await admin.get("/api/lookups");
  return res.body[kind].find((row: any) => (row.title ?? row.name) === match).id as number;
};

describe("J01 · acesso", () => {
  it("recusa sem sessão, com token inválido, inativo e sem vínculo", async () => {
    const anonymous = await t.app.inject({ method: "GET", url: "/api/leads" });
    expect(anonymous.statusCode).toBe(401);
    const forged = await t.app.inject({ method: "GET", url: "/api/leads", headers: { authorization: "Bearer abc.def.ghi" } });
    expect(forged.statusCode).toBe(401);
    const inactive = await t.login({ email: "inativo@example.test", status: "inactive" });
    expect(inactive.token).toBeUndefined();
    expect((await inactive.get("/api/leads")).status).toBe(401);
  });

  it("revogar a sessão ou desativar a conta bloqueia a próxima operação", async () => {
    const staff = await t.login({ email: "revogado@example.test", permissions: ["green_crm_view"] });
    expect((await staff.get("/api/leads")).status).toBe(200);
    await t.owner.query("update green.profiles set sessions_revoked_at=now() + interval '1 second' where id=$1", [staff.id]);
    expect((await staff.get("/api/leads")).status).toBe(403);
    const other = await t.login({ email: "desativado@example.test", permissions: ["green_crm_view"] });
    await t.owner.query("update green.profiles set status='inactive' where id=$1", [other.id]);
    expect((await other.get("/api/leads")).status).toBe(403);
  });

  it("aplica as flags em toda a API; flag nunca configurada segue liberada, como no legado", async () => {
    const denied = await t.login({ email: "negado@example.test" }); // todas as flags materializadas como negadas
    expect((await denied.get("/api/tasks")).status).toBe(403);
    expect((await denied.get("/api/leads")).status).toBe(403);
    const migrated = await t.login({ email: "migrado@example.test", permissions: {} }); // flag nunca configurada
    expect((await migrated.get("/api/tasks")).status).toBe(200);
    const me = await denied.get("/api/me");
    expect(me.body.abilities).toMatchObject({ viewCrm: false, revealPasswords: false, admin: false });
  });

  it("o papel da API não é dono e o navegador não tem acesso ao schema", async () => {
    await expect(t.apiDb.query("drop table green.leads")).rejects.toThrow();
    await expect(t.workerDb.query("select * from green.password_vault")).rejects.toThrow(/permission denied/);
    const rls = await t.owner.query("select tablename from pg_tables where schemaname='green' and not rowsecurity");
    expect(rls).toEqual([]);
  });
});

describe("J02 · cadastro PF/PJ e ficha", () => {
  let leadId = 0;

  it("cadastra PF, gera códigos, contato e auditoria", async () => {
    const operator = await lookup("operators", "AMIL");
    const res = await admin.post("/api/leads", {
      name: "Maria Sintética", client_type: "PF", document_number: "529.982.247-25", phone: "(11) 98888-7777", email: "Maria@Example.test",
      current_operator_id: operator, current_paid_value: "1.234,56", proposed_value: "1000", lives_qty: "2", renewal_month: "5", temperature: "quente",
    });
    expect(res.status).toBe(200);
    leadId = res.body.id;
    const record = (await admin.get(`/api/leads/${leadId}`)).body;
    expect(record.lead).toMatchObject({ lead_code: `GREEN-${String(leadId).padStart(6, "0")}`, phone_normalized: "5511988887777", email: "maria@example.test", current_paid_value: "1234.56", status_title: "Novo", temperature: "quente" });
    expect(record.client.client_code).toMatch(/^CLI-\d{4}-\d{6}$/);
    expect(record.client.document_type).toBe("CPF");
    expect(record.audit.map((a: any) => a.action)).toContain("created");
  });

  it("deduplica por telefone sem apagar documento (D-002) e gera outra oportunidade", async () => {
    const res = await admin.post("/api/leads", { name: "Maria Sintética", phone: "11988887777" });
    const record = (await admin.get(`/api/leads/${res.body.id}`)).body;
    const first = (await admin.get(`/api/leads/${leadId}`)).body;
    expect(record.lead.client_id).toBe(first.lead.client_id);
    expect(record.client.document_number).toBe("52998224725");
    expect(record.client.client_type).toBe("PF");
    expect(record.contacts).toHaveLength(1);
    expect(record.contacts[0].email).toBe("maria@example.test");
  });

  it("edita registrando antes/depois e preserva o follow-up (D-003)", async () => {
    await t.owner.query("update green.leads set next_followup_at='2027-01-10 09:00:00' where id=$1", [leadId]);
    const before = (await admin.get(`/api/leads/${leadId}`)).body;
    const res = await admin.post("/api/leads", {
      id: leadId, client_id: before.lead.client_id, name: "Maria Sintética", client_type: "PF", document_number: "52998224725",
      phone: "11988887777", email: "maria@example.test", status_id: before.lead.status_id, temperature: "frio", proposed_value: "1000,00", current_paid_value: "1234.56",
      lives_qty: 3, renewal_month: 5, current_operator_id: before.lead.current_operator_id,
    });
    expect(res.status).toBe(200);
    const after = (await admin.get(`/api/leads/${leadId}`)).body;
    expect(after.lead.next_followup_at).toBe("2027-01-10 09:00:00");
    const actions = after.audit.map((a: any) => a.action);
    expect(actions).toContain("temperature_changed");
    const updated = after.audit.find((a: any) => a.action === "updated");
    expect(JSON.parse(updated.new_data)).toEqual({ lives_qty: 3 });
  });

  it("mantém contatos, vidas, interações e tarefas após recarregar", async () => {
    const record = (await admin.get(`/api/leads/${leadId}`)).body;
    expect((await admin.post("/api/contacts", { client_id: record.lead.client_id, name: "João", phone: "1133334444", is_primary: 0 })).status).toBe(200);
    expect((await admin.post(`/api/leads/${leadId}/lives`, { name: "Dependente", age: "7", birth_date: "2019-03-02", relationship: "filha" })).status).toBe(200);
    expect((await admin.post(`/api/leads/${leadId}/interactions`, { subject: "Ligação", description: "Contato feito" })).status).toBe(200);
    expect((await admin.post(`/api/leads/${leadId}/tasks`, { title: "Retornar", due_date: "2027-02-01" })).status).toBe(200);
    const after = (await admin.get(`/api/leads/${leadId}`)).body;
    expect(after.contacts).toHaveLength(2);
    expect(after.lives[0]).toMatchObject({ age: 7, birth_date: "2019-03-02" });
    expect(after.interactions[0]).toMatchObject({ subject: "Ligação", interaction_type: "manual" });
    expect(after.tasks[0]).toMatchObject({ title: "Retornar", due_date: "2027-02-01 09:00:00", status: "aberta", priority: "media" });
    expect(after.lead.last_interaction_at).toBeTruthy();
    expect((await admin.post(`/api/tasks/${after.tasks[0].id}/complete`)).status).toBe(200);
    expect((await admin.del(`/api/contacts/${after.contacts[1].id}`)).status).toBe(200);
  });

  it("cadastra PJ e aplica os filtros da capa", async () => {
    await admin.post("/api/leads", { name: "Açaí Comércio Ltda", legal_name: "Açaí Comércio", client_type: "PJ", document_number: "11.222.333/0001-81", phone: "21977776666", proposed_value: "5000", region: "Niterói" });
    const names = async (qs: string) => (await admin.get(`/api/leads?${qs}`)).body.data.map((l: any) => l.client_name);
    expect(await names("client_name=acai")).toEqual(["Açaí Comércio Ltda"]);
    expect(await names("document_number=11.222.333")).toEqual(["Açaí Comércio Ltda"]);
    expect(await names("phone=(21)97777")).toEqual(["Açaí Comércio Ltda"]);
    expect(await names("proposed_min=4.000,00")).toEqual(["Açaí Comércio Ltda"]);
    expect(await names("search=niteroi")).toEqual([]);
    expect(await names("region=niteroi")).toEqual(["Açaí Comércio Ltda"]);
    expect(await names("client_name=%25")).toEqual([]);
  });

  it("exclui logicamente", async () => {
    const res = await admin.post("/api/leads", { name: "Descartável" });
    expect((await admin.del(`/api/leads/${res.body.id}`)).status).toBe(200);
    expect((await admin.get(`/api/leads/${res.body.id}`)).status).toBe(404);
    expect((await t.owner.one("select deleted from green.leads where id=$1", [res.body.id]))!.deleted).toBe(true);
  });
});

describe("Configurações (R108–R119)", () => {
  it("normaliza operadoras, recusa duplicidade e salva planos (D-004)", async () => {
    const saved = await admin.post("/api/settings/operators", { name: "sul america" });
    expect(saved.status).toBe(409); // normaliza para SULAMÉRICA, já existente
    const operator = (await admin.post("/api/settings/operators", { name: "Nova Saúde" })).body.id;
    expect((await admin.post("/api/settings/plans", { name: "Ouro" })).status).toBe(400);
    expect((await admin.post("/api/settings/plans", { name: "  Ouro  Plus ", operator_id: operator })).status).toBe(200);
    const plans = (await admin.get("/api/settings/plans")).body.data;
    expect(plans.find((p: any) => p.operator_id === operator)).toMatchObject({ name: "OURO PLUS", normalized_name: "OURO PLUS" });
    expect((await admin.post("/api/settings/statuses", { title: "NOVO" })).status).toBe(409);
    expect((await admin.post("/api/settings/statuses", { title: "Retomar", sort: "14", is_final: 0 })).status).toBe(200);
  });
});
