/** G25 · agenda: visões por vencimento, acesso pelo pai, conclusão sem repetição e reagendamento com motivo. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "duda"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => t.close());

const save = (key: string, body: Record<string, unknown>) => who[key]!.post("/api/tasks", body);
const create = async (key: string, title: string, body: Record<string, unknown> = {}) => {
  const res = await save(key, { title, ...body });
  expect(res.status).toBe(200);
  return res.body.id as number;
};
const list = async (key: string, query = "") => ((await who[key]!.get(`/api/tasks?limit=100&${query}`)).body.data as any[]).map((x) => x.title as string).sort();
const audits = (action: string, lead: number) => t.owner.query("select new_data from green.audit_logs where entity_type='lead' and entity_id=$1 and action=$2 order by id", [lead, action]);
const notes = (lead: number) => t.owner.query("select subject, description from green.interactions where lead_id=$1 and interaction_type='system' and not deleted order by id", [lead]);

describe("G25 · visões da agenda", () => {
  it("separa hoje, atrasadas, próximas e concluídas", async () => {
    const today = (await t.owner.one("select to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as d"))!.d as string;
    await create("ana", "Visão atrasada", { due_date: "2020-01-10T09:00" });
    await create("ana", "Visão de hoje", { due_date: `${today}T23:59` });
    await create("ana", "Visão futura", { due_date: "2035-01-10T09:00" });
    await create("ana", "Visão sem data");
    const done = await create("ana", "Visão feita", { due_date: "2020-01-09T09:00" });
    await who.ana!.post(`/api/tasks/${done}/status`, { status: "concluida" });

    expect(await list("ana", "view=atrasadas&search=Visão")).toEqual(["Visão atrasada"]);
    expect(await list("ana", "view=hoje&search=Visão")).toEqual(["Visão de hoje"]);
    expect(await list("ana", "view=proximas&search=Visão")).toEqual(["Visão futura"]);
    expect(await list("ana", "view=concluidas&search=Visão")).toEqual(["Visão feita"]);
    expect(await list("ana", "search=Visão")).toHaveLength(5);
  });
});

describe("G25 · quem vê cada tarefa", () => {
  it("vinculada segue o acesso à oportunidade, geral segue o responsável e a transferência leva as abertas", async () => {
    const lead = s.lead.souza;
    const linked = await create("ana", "Acesso vinculada", { lead_id: lead, due_date: "2035-02-01T09:00" });
    await create("ana", "Acesso geral");
    expect(await list("lia", "search=Acesso")).toEqual(["Acesso geral", "Acesso vinculada"]);
    expect(await list("caio", "search=Acesso")).toEqual([]);
    expect(await list("duda", "search=Acesso")).toEqual([]);
    expect((await who.duda!.get(`/api/tasks/${linked}`)).status).toBe(404);

    const caio = (await t.owner.one("select id from green.profiles where email='caio@example.test'"))!.id;
    expect((await who.lia!.post(`/api/leads/${lead}/transfer`, { owner_id: caio, reason: "Férias" })).status).toBe(200);
    expect((await who.ana!.get(`/api/tasks/${linked}`)).status).toBe(404);
    expect((await who.ana!.get(`/api/leads/${lead}`)).status).toBe(404);
    expect(await list("ana", "search=Acesso")).toEqual(["Acesso geral"]);
    expect((await who.caio!.get(`/api/tasks/${linked}`)).body.data.responsible_id).toBe(caio);
  });
});

describe("G25 · conclusão e reagendamento", () => {
  it("concluir duas vezes registra uma só", async () => {
    const lead = s.lead.lima;
    const task = await create("caio", "Concluir uma vez", { lead_id: lead, due_date: "2035-03-01T09:00" });
    for (let i = 0; i < 2; i++) expect((await who.caio!.post(`/api/tasks/${task}/status`, { status: "concluida" })).status).toBe(200);
    expect(await audits("task_status_changed", lead)).toHaveLength(1);
  });

  it("mudar o vencimento de uma tarefa aberta pede o motivo e o guarda no histórico", async () => {
    const lead = s.lead.lima;
    const task = await create("caio", "Ligar de volta", { lead_id: lead, due_date: "2035-04-01T09:00" });
    const edit = (body: Record<string, unknown>) => save("caio", { id: task, lead_id: lead, title: "Ligar de volta", status: "aberta", ...body });
    const blocked = await edit({ due_date: "2035-04-02T09:00" });
    expect([blocked.status, blocked.body.message, blocked.body.require_reason]).toEqual([422, "Informe o motivo do reagendamento.", true]);
    expect((await edit({ due_date: "2035-04-01T09:00", notes: "Só uma observação" })).status).toBe(200);
    expect((await edit({ due_date: "2035-04-02T09:00", reason: "Cliente viajando" })).status).toBe(200);
    const [record] = await audits("task_rescheduled", lead);
    expect(JSON.parse(record!.new_data as string)).toMatchObject({ reason: "Cliente viajando", due_date: "2035-04-02 09:00:00" });
    expect((await notes(lead)).at(-1)).toMatchObject({ subject: "Tarefa reagendada", description: "Ligar de volta: de 01/04/2035 09:00 para 02/04/2035 09:00. Motivo: Cliente viajando" });
  });

  it("tarefa geral reagendada guarda o motivo na auditoria", async () => {
    const task = await create("ana", "Geral adiada", { due_date: "2035-06-01T09:00" });
    expect((await save("ana", { id: task, title: "Geral adiada", status: "aberta", due_date: "" })).status).toBe(422);
    expect((await save("ana", { id: task, title: "Geral adiada", status: "aberta", due_date: "", reason: "Sem data definida" })).status).toBe(200);
    const record = await t.owner.one("select new_data from green.audit_logs where entity_type='task' and entity_id=$1 and action='task_rescheduled'", [task]);
    expect(JSON.parse(record!.new_data as string)).toMatchObject({ reason: "Sem data definida", due_date: null });
  });

  it("o primeiro retorno não pede motivo; mudar a data marcada pede", async () => {
    const lead = s.lead.horizonte;
    const followup = (body: Record<string, unknown>) => who.duda!.post(`/api/leads/${lead}/followup`, body);
    expect((await followup({ next_followup_at: "2035-05-01T10:00" })).status).toBe(200);
    const blocked = await followup({ next_followup_at: "2035-05-03T10:00" });
    expect([blocked.status, blocked.body.require_reason]).toEqual([422, true]);
    expect((await followup({ next_followup_at: "2035-05-03T10:00", reason: "Aguardando orçamento" })).status).toBe(200);
    expect((await notes(lead)).at(-1)).toMatchObject({ subject: "Retorno reagendado", description: "De 01/05/2035 10:00 para 03/05/2035 10:00. Motivo: Aguardando orçamento" });
    // Registrar o que aconteceu já explica a nova data.
    expect((await followup({ subject: "Falei por telefone", next_followup_at: "2035-05-10T10:00" })).status).toBe(200);
  });
});
