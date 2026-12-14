/** G29 e F07 · venda por qualquer caminho: mesma finalização, sem duplicar, tudo ou nada, e fila sem comissão. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
let grade: number;

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "ana", "caio", "lia"]) who[key] = await t.signIn(`${key}@example.test`);
  grade = (await who.admin!.post("/api/grades", { name: "Grade G29" })).body.id;
  const version = (await who.admin!.post("/api/grade-versions", { grade_id: grade, version_name: "Única", valid_from: "2020-01-01" })).body.id;
  const rule = await who.admin!.post("/api/grade-rules", {
    grade_version_id: version, operator_id: s.operator,
    installments: ["100", "50"].map((commission_rate, i) => ({ installment_no: i + 1, installment_label: `${i + 1}ª`, commission_rate, due_offset_months: i })),
  });
  expect(rule.status).toBe(200);
});
afterAll(async () => t.close());

const agenda = (sale: number) =>
  t.owner.query("select installment_no, due_month, due_year, expected_amount, status from green.commission_installments where sale_id=$1 and not deleted order by installment_no", [sale]);
const lead = async (name: string) => (await who.admin!.post("/api/leads", { name, proposed_value: "600,00", lives_qty: 2 })).body.id as number;
const client = async (id: number) => (await who.admin!.get(`/api/leads/${id}`)).body.client.id as number;
const acceptedQuote = async (leadId: number) => {
  const quote = (await who.admin!.post("/api/quotes", { lead_id: leadId, operator_id: s.operator, monthly_value: "600,00" })).body.id as number;
  expect((await who.admin!.post(`/api/quotes/${quote}/accept`)).status).toBe(200);
  return quote;
};
const pending = async (key: string) => ((await who[key]!.get("/api/commissions/pending-sales?tamanho=100")).body.data as any[]).map((r) => r.id as number);

describe("G29 · a mesma venda por qualquer caminho", () => {
  it("com a mesma grade, cotação e venda direta geram a mesma agenda e os mesmos registros", async () => {
    const quoted = await lead("Caminho Cotação");
    const quote = await acceptedQuote(quoted);
    const converted = await who.admin!.post(`/api/quotes/${quote}/convert`, { commission_grade_id: grade });
    expect(converted.status).toBe(200);
    const direct = await lead("Caminho Direto");
    const sale = await who.admin!.post("/api/sales", { lead_id: direct, client_id: await client(direct), operator_id: s.operator, sale_value: "600,00", sale_date: new Date().toLocaleDateString("sv-SE"), commission_grade_id: grade });
    expect(sale.status).toBe(200);

    expect(await agenda(converted.body.id)).toEqual(await agenda(sale.body.id));
    expect(await agenda(sale.body.id)).toHaveLength(2);
    for (const id of [converted.body.id, sale.body.id]) {
      const made = await t.owner.one(
        `select sale_code is not null as code, (select count(*)::int from green.sale_implantation_checklist c where c.sale_id=s.id) as items,
                (select count(*)::int from green.audit_logs a where a.entity_type='sale' and a.entity_id=s.id and a.action='sale_created') as audited
           from green.sales s where s.id=$1`, [id]);
      expect(made).toEqual({ code: true, items: 9, audited: 1 });
    }
  });

  it("sem grade a venda entra na fila do financeiro, sem comissão inventada, e sai ao ser configurada", async () => {
    const id = await lead("Sem Grade");
    const quote = await acceptedQuote(id);
    const converted = await who.admin!.post(`/api/quotes/${quote}/convert`);
    expect(converted.body.message).toBe("Venda criada. Implantação pendente; a comissão aguarda a escolha da grade.");
    expect(await agenda(converted.body.id)).toEqual([]);
    const row = (await who.admin!.get("/api/commissions/pending-sales?tamanho=100")).body.data.find((r: any) => r.id === converted.body.id);
    expect(row).toMatchObject({ client_name: "Sem Grade", responsible_name: expect.any(String), sale_value: "600.00" });
    const form = (await who.admin!.get(`/api/sales/form?id=${converted.body.id}`)).body.sale;
    expect((await who.admin!.post("/api/sales", { ...form, commission_grade_id: grade })).status).toBe(200);
    expect(await pending("admin")).not.toContain(converted.body.id);
  });

  it("a fila respeita o alcance financeiro e a permissão", async () => {
    expect((await who.ana!.get("/api/commissions/pending-sales")).status).toBe(403);
  });
});

describe("G29 · envio repetido e gravação interrompida", () => {
  it("o mesmo formulário enviado duas vezes, até ao mesmo tempo, cria uma venda e um cliente", async () => {
    const body = { quick_client_name: "Cliente Repetido", operator_id: s.operator, sale_value: "100,00", sale_date: "2026-03-10", request_id: "pedido-unico-1" };
    const [a, b] = await Promise.all([who.caio!.post("/api/sales", body), who.caio!.post("/api/sales", body)]);
    const c = await who.caio!.post("/api/sales", body);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect(new Set([a.body.id, b.body.id, c.body.id]).size).toBe(1);
    expect((await t.owner.one("select count(*)::int as n from green.clients where name='Cliente Repetido'"))!.n).toBe(1);
  });

  it("falha no meio desfaz venda, cliente e etapa", async () => {
    const id = await lead("Interrompida");
    const before = (await t.owner.one("select status_id from green.leads where id=$1", [id]))!.status_id;
    await t.owner.query("create function green.boom() returns trigger language plpgsql as $$ begin raise exception 'interrompido'; end $$");
    await t.owner.query("create trigger boom before insert on green.interactions for each row when (new.subject = 'Venda criada') execute function green.boom()");
    try {
      const res = await who.admin!.post("/api/sales", { lead_id: id, client_id: await client(id), operator_id: s.operator, sale_value: "100,00", sale_date: "2026-03-10", commission_grade_id: grade });
      expect(res.status).toBe(500);
    } finally {
      await t.owner.query("drop trigger boom on green.interactions");
      await t.owner.query("drop function green.boom()");
    }
    expect((await t.owner.one("select count(*)::int as n from green.sales where lead_id=$1", [id]))!.n).toBe(0);
    expect((await t.owner.one("select status_id from green.leads where id=$1", [id]))!.status_id).toBe(before);
  });

  it("venda direta não pede lead", async () => {
    const res = await who.caio!.post("/api/sales", { quick_client_name: "Sem Lead", operator_id: s.operator, sale_value: "100,00", sale_date: "2026-03-10" });
    expect(res.status).toBe(200);
    expect((await t.owner.one("select lead_id from green.sales where id=$1", [res.body.id]))!.lead_id).toBeNull();
    expect((await t.owner.one("select count(*)::int as n from green.leads l join green.clients c on c.id=l.client_id where c.name='Sem Lead'"))!.n).toBe(0);
  });
});
