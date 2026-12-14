/** G31 · F11, F12 e F13: um ciclo por contrato, rotina sem duplicar, renovação ligada e contato só de gente. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "ana", "caio", "duda"]) who[key] = await t.signIn(`${key}@example.test`);
  // O contrato do cenário não entra nas contas deste arquivo.
  await t.owner.query("update green.sales set fidelity_until=null");
});
afterAll(async () => t.close());

const inDays = async (days: number) => (await t.owner.one("select (current_date + $1::int)::text as d", [days]))!.d as string;
const lead = async (name: string, extra: Record<string, unknown> = {}, session = who.ana!) =>
  (await session.post("/api/leads", { name, ...extra })).body.id as number;
const clientOf = async (id: number) => (await who.admin!.get(`/api/leads/${id}`)).body.client.id as number;
const contract = async (days: number, extra: Record<string, unknown> = {}, session = who.ana!) => {
  const made = await session.post("/api/sales", { sale_date: "2025-01-10", sale_value: "900,00", operator_id: s.operator, fidelity_until: await inDays(days), ...extra });
  expect(made.status).toBe(200);
  return made.body.id as number;
};
const rows = async (query = "", session = who.ana!) => (await session.get(`/api/renewals?tamanho=100&${query}`)).body.data as any[];
const tasksOf = (sale: number) => t.owner.query("select * from green.tasks where sale_id=$1 and not deleted order by id", [sale]);
const routine = async (session = who.ana!) => (await session.post("/api/renewals/routine")).body as { created: number; existing: number };

describe("G31 · um ciclo por contrato", () => {
  it("venda direta e dois contratos do mesmo lead com datas diferentes dão três ciclos, sem criar lead", async () => {
    const owner = await lead("Grupo Dois Contratos");
    const client = await clientOf(owner);
    const first = await contract(20, { lead_id: owner, client_id: client });
    const second = await contract(50, { lead_id: owner, client_id: client });
    const direct = await contract(35, { quick_client_name: "Cliente Direto" });
    const leads = async () => (await t.owner.one("select count(*)::int as n from green.leads"))!.n as number;
    const before = await leads();

    const list = await rows();
    const mine = list.filter((r) => [first, second, direct].includes(r.sale_id));
    // Os dois do mesmo cliente ficam juntos, na ordem do vencimento mais próximo.
    expect(mine.map((r) => r.sale_id)).toEqual([first, second, direct]);
    expect(list.filter((r) => r.lead_id === owner && r.row_source === "lead")).toEqual([]);

    for (const sale of [first, second, direct]) {
      expect((await who.ana!.post("/api/renewals/followup", { sale_id: sale, due_at: await inDays(2) })).body.created).toBe(true);
    }
    expect((await who.ana!.post("/api/renewals/followup", { sale_id: direct, due_at: await inDays(9) })).body).toMatchObject({ created: false });
    for (const sale of [first, second, direct]) expect(await tasksOf(sale)).toHaveLength(1);
    expect(await leads()).toBe(before);
    expect((await rows()).filter((r) => r.sale_id === direct)[0]).toMatchObject({ no_future_task: 0, next_followup_at: `${await inDays(2)} 09:00:00` });
    // O retorno do contrato direto aparece na agenda de quem cuida dele.
    const agenda = (await who.ana!.get("/api/tasks?tamanho=100")).body.data as any[];
    expect(agenda.filter((task) => task.sale_id === direct)).toHaveLength(1);
    for (const sale of [first, second, direct]) await who.ana!.post(`/api/sales/${sale}/cancel`);
  });

  it("repetir a rotina não duplica; concluído, só a janela seguinte cria outro", async () => {
    const sale = await contract(45, { quick_client_name: "Rotina Sessenta" });
    const far = await contract(75, { quick_client_name: "Rotina Fora" });
    expect(await routine()).toMatchObject({ created: 1 });
    expect(await routine()).toMatchObject({ created: 0, existing: 1 });
    const [task] = await tasksOf(sale);
    expect(task).toMatchObject({ purpose: "renovacao", cycle_window: 60, responsible_id: s.id.ana, lead_id: null });
    expect(task!.title).toContain("vence em");
    expect(await tasksOf(far)).toEqual([]);

    await who.ana!.post(`/api/tasks/${task!.id}/complete`);
    expect(await routine()).toMatchObject({ created: 0 });
    expect((await rows()).find((r) => r.sale_id === sale)).toMatchObject({ no_recent_contact: 0, no_future_task: 1 });
    // O vencimento chega mais perto: a janela de 30 dias pede um novo retorno, uma vez só.
    await t.owner.query("update green.sales set fidelity_until=$2 where id=$1", [sale, await inDays(25)]);
    expect(await routine()).toMatchObject({ created: 1 });
    expect(await routine()).toMatchObject({ created: 0 });
    expect((await tasksOf(sale)).map((r) => r.cycle_window)).toEqual([60, 30]);
  });

  it("contrato cancelado sai da carteira e o retorno aberto é cancelado", async () => {
    const sale = await contract(28, { quick_client_name: "Rotina Cancela" });
    await routine();
    expect((await rows()).map((r) => r.sale_id)).toContain(sale);
    await who.ana!.post(`/api/sales/${sale}/cancel`);
    expect((await rows()).map((r) => r.sale_id)).not.toContain(sale);
    expect((await tasksOf(sale))[0]).toMatchObject({ status: "cancelada" });
    expect((await who.ana!.post("/api/renewals/followup", { sale_id: sale, due_at: await inDays(1) })).status).toBe(409);
  });

  it("outra carteira não cria retorno nem renovação no contrato alheio", async () => {
    const sale = await contract(15, { quick_client_name: "Rotina Alheia" });
    expect(await routine(who.duda!)).toMatchObject({ created: 0, existing: 0 });
    expect((await who.duda!.post("/api/renewals/followup", { sale_id: sale, due_at: await inDays(1) })).status).toBe(404);
    expect((await who.duda!.post("/api/renewals/opportunity", { sale_id: sale })).status).toBe(404);
    expect((await rows("", who.duda!)).map((r) => r.sale_id)).not.toContain(sale);
    await who.ana!.post(`/api/sales/${sale}/cancel`);
  });
});

describe("G31 · renovação com histórico", () => {
  it("abre uma oportunidade ligada ao contrato, uma vez, e a venda nova aponta para a anterior", async () => {
    const old = await contract(22, { quick_client_name: "Renova Sempre" });
    await routine();
    const opened = await who.ana!.post("/api/renewals/opportunity", { sale_id: old });
    expect(opened.body).toMatchObject({ created: true });
    expect((await who.ana!.post("/api/renewals/opportunity", { sale_id: old })).body).toMatchObject({ created: false, id: opened.body.id });
    const record = (await who.ana!.get(`/api/leads/${opened.body.id}`)).body;
    expect(record.renewal_of).toMatchObject({ id: old });
    expect(record.lead).toMatchObject({ current_paid_value: "900.00", owner_id: s.id.ana });
    // Não repete a linha como intenção por mês.
    expect((await rows()).filter((r) => r.lead_id === opened.body.id)).toEqual([]);

    const renewed = await contract(400, { lead_id: opened.body.id, client_id: record.client.id });
    expect((await who.ana!.get(`/api/sales/${renewed}`)).body.renewal).toMatchObject({ previous: { id: old } });
    expect((await who.ana!.get(`/api/sales/${old}`)).body.renewal).toMatchObject({ next: { id: renewed }, opportunity: { id: opened.body.id } });
    expect((await tasksOf(old))[0]).toMatchObject({ status: "concluida" });
    expect((await rows()).find((r) => r.sale_id === old)).toMatchObject({ renewed_by: expect.any(String) });
    expect((await routine()).created).toBe(0);
  });
});

describe("G31 · contato de gente e retorno combinado (F12, F13)", () => {
  const row = async (id: number) => (await rows("grupo=intencoes")).find((r) => r.lead_id === id);
  const month = () => (new Date().getMonth() % 12) + 1;

  it("nota interna não para o relógio; conversa registrada para", async () => {
    const id = await lead("Só Nota", { renewal_month: month() });
    await who.ana!.post(`/api/leads/${id}/interactions`, { interaction_type: "nota_interna", subject: "Conferir documento" });
    expect(await row(id)).toMatchObject({ last_contact_at: null, no_recent_contact: 1 });
    expect((await who.ana!.get(`/api/leads/${id}`)).body.summary).toMatchObject({ last_interaction: null, first_contact: { at: null } });
    await who.ana!.post(`/api/leads/${id}/interactions`, { subject: "Ligação feita" });
    expect(await row(id)).toMatchObject({ no_recent_contact: 0 });
  });

  it("tarefa interna não substitui o retorno; reagendar e concluir aparecem igual na ficha e nos reajustes", async () => {
    const id = await lead("Só Cadastro", { renewal_month: month(), next_followup_at: "" });
    await who.ana!.post(`/api/leads/${id}/tasks`, { title: "Completar cadastro", purpose: "interna", due_date: `${await inDays(3)}T09:00` });
    expect(await row(id)).toMatchObject({ no_future_task: 1, next_followup_at: null });
    expect((await who.ana!.get(`/api/leads/${id}`)).body.summary.next_action).toBeNull();

    const call = (await who.ana!.post("/api/tasks", { lead_id: id, title: "Ligar sobre o reajuste", due_date: `${await inDays(5)}T10:00` })).body.id as number;
    expect(await row(id)).toMatchObject({ no_future_task: 0, next_followup_at: `${await inDays(5)} 10:00:00` });
    await who.ana!.post("/api/tasks", { id: call, lead_id: id, title: "Ligar sobre o reajuste", due_date: `${await inDays(8)}T10:00`, status: "aberta", reason: "Cliente pediu" });
    expect(await row(id)).toMatchObject({ next_followup_at: `${await inDays(8)} 10:00:00` });
    expect((await who.ana!.get(`/api/leads/${id}`)).body.summary.next_action).toMatchObject({ title: "Ligar sobre o reajuste" });
    await who.ana!.post(`/api/tasks/${call}/complete`);
    expect(await row(id)).toMatchObject({ no_future_task: 1, next_followup_at: null });
  });
});

describe("G31 · janelas configuráveis", () => {
  it("só quem configura altera, e a rotina passa a usar os novos dias", async () => {
    expect((await who.ana!.post("/api/settings/renewal-windows", { windows: "10" })).status).toBe(403);
    expect((await who.admin!.post("/api/settings/renewal-windows", { windows: "0, 400" })).status).toBe(400);
    expect((await who.admin!.post("/api/settings/renewal-windows", { windows: "7, 90, 90" })).body.data).toEqual([90, 7]);
    const sale = await contract(75, { quick_client_name: "Janela Noventa" });
    await routine();
    expect((await tasksOf(sale))[0]).toMatchObject({ cycle_window: 90 });
    await who.admin!.post("/api/settings/renewal-windows", { windows: "60,30,7" });
  });
});
