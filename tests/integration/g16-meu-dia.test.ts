/** G16 · Meu dia: seções que não se repetem (F18), uma agenda só (F13) e visão própria ou da equipe. */
import { findSessionUser, myDay } from "@green/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "duda", "bia", "mara"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => t.close());

type Item = { kind: string; id: number; lead_id: number | null; code: string | null };
type Day = { view: string; team_available: boolean; totals: Record<string, number>; items: Record<string, Item[]>; next: Item | null };

const day = async (key: string, query = "") => {
  const response = await who[key]!.get(`/api/my-day${query}`);
  expect(response.status).toBe(200);
  return response.body as Day;
};
const all = (d: Day) => Object.values(d.items).flat();
const has = (d: Day, section: string, kind: string, id: number) => d.items[section]!.some((i) => i.kind === kind && i.id === id);
const task = async (key: string, title: string, due: string | null, lead_id?: number) => {
  const response = await who[key]!.post("/api/tasks", { title, due_date: due, lead_id });
  expect(response.status).toBe(200);
  return response.body.id as number;
};
const followup = (key: string, lead: number, body: Record<string, unknown>) => who[key]!.post(`/api/leads/${lead}/followup`, body);
const record = async (key: string, lead: number) => (await who[key]!.get(`/api/leads/${lead}`)).body;

describe("G16 · fila de trabalho", () => {
  it("às 14h, a tarefa das 10h está só em atrasadas, a das 16h só em hoje e a concluída em nenhuma", async () => {
    const overdue = await task("ana", "Das dez", "2030-01-15T10:00");
    const today = await task("ana", "Das dezesseis", "2030-01-15T16:00");
    const done = await task("ana", "Já feita", "2030-01-15T09:00");
    expect((await who.ana!.post(`/api/tasks/${done}/status`, { status: "concluida" })).status).toBe(200);
    const soon = await task("ana", "Daqui a três dias", "2030-01-18T09:00");
    const undated = await task("ana", "Sem prazo", null);
    const far = await task("ana", "Mês que vem", "2030-02-20T09:00");

    const viewer = (await findSessionUser(t.apiDb, { provider: "local", subject: String(s.id.ana), issuedAt: Math.floor(Date.now() / 1000) }))!;
    const queue = (await myDay(t.apiDb, viewer, {}, "2030-01-15 14:00:00")) as unknown as Day;
    const full = async (secao: string) => ((await myDay(t.apiDb, viewer, { secao }, "2030-01-15 14:00:00")) as unknown as Day).items[secao]!.filter((i) => i.kind === "tarefa").map((i) => i.id);

    expect(await full("atrasadas")).toEqual([overdue]);
    expect(await full("hoje")).toEqual([today]);
    expect(await full("proximas")).toEqual([soon]);
    expect(await full("sem_data")).toEqual([undated]);
    const keys = all(queue).map((i) => `${i.kind}-${i.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain(`tarefa-${done}`);
    expect(keys).not.toContain(`tarefa-${far}`);
    expect(queue.next).toMatchObject({ kind: "tarefa", id: overdue });
    for (const id of [overdue, today, soon, undated, far]) await who.ana!.del(`/api/tasks/${id}`);
  });

  it("oportunidade nova espera o primeiro contato e sai quando ele é registrado", async () => {
    expect(has(await day("ana"), "novos", "novo", s.lead.souza)).toBe(true);
    expect((await who.ana!.post(`/api/leads/${s.lead.souza}/interactions`, { subject: "Primeira conversa" })).status).toBe(200);
    expect(all(await day("ana")).some((i) => i.lead_id === s.lead.souza)).toBe(false);
  });

  it("um retorno concluído deixa a fila e atualiza a ficha", async () => {
    expect((await followup("ana", s.lead.souza, { next_followup_at: "2020-01-10T09:00" })).status).toBe(200);
    expect(has(await day("ana"), "atrasadas", "retorno", s.lead.souza)).toBe(true);

    expect((await followup("ana", s.lead.souza, {})).body.message).toBe("Informe o que aconteceu ou a nova data.");
    expect((await followup("ana", s.lead.souza, { subject: "Retornei por telefone" })).status).toBe(200);
    expect(all(await day("ana")).some((i) => i.lead_id === s.lead.souza)).toBe(false);
    const sheet = await record("ana", s.lead.souza);
    expect(sheet.lead.next_followup_at).toBeNull();
    expect(JSON.stringify(sheet)).toContain("Retornei por telefone");
  });

  it("com tarefa aberta só a tarefa aparece; concluir não faz o retorno vencido reaparecer", async () => {
    await followup("ana", s.lead.souza, { next_followup_at: "2020-03-01T09:00" });
    const id = await task("ana", "Ligar", "2020-03-01T09:00", s.lead.souza);
    let queue = await day("ana");
    expect(has(queue, "atrasadas", "tarefa", id)).toBe(true);
    expect(has(queue, "atrasadas", "retorno", s.lead.souza)).toBe(false);

    expect((await who.ana!.post(`/api/tasks/${id}/status`, { status: "concluida" })).status).toBe(200);
    queue = await day("ana");
    expect(all(queue).some((i) => i.lead_id === s.lead.souza)).toBe(false);
    expect((await record("ana", s.lead.souza)).lead.next_followup_at).toBeNull();
  });

  it("concluir uma tarefa não apaga o retorno marcado para depois", async () => {
    await followup("ana", s.lead.souza, { next_followup_at: "2035-05-05T09:00" });
    const id = await task("ana", "Enviar material", "2020-03-02T09:00", s.lead.souza);
    await who.ana!.post(`/api/tasks/${id}/status`, { status: "concluida" });
    expect((await record("ana", s.lead.souza)).lead.next_followup_at).toContain("2035-05-05");
    await followup("ana", s.lead.souza, { subject: "Encerrado" });
  });

  it("a gerente alterna entre a própria fila e a da equipe; a consultora não vê a equipe", async () => {
    const lima = await task("caio", "Tarefa do Caio", "2020-01-01T09:00", s.lead.lima);
    const horizonte = await task("duda", "Tarefa da Duda", "2020-01-01T09:00", s.lead.horizonte);

    const own = await day("lia");
    expect(own).toMatchObject({ view: "minha", team_available: true });
    expect(all(own).some((i) => i.id === lima && i.kind === "tarefa")).toBe(false);

    const team = await day("lia", "?visao=equipe");
    expect(team.view).toBe("equipe");
    expect(has(team, "atrasadas", "tarefa", lima)).toBe(true);
    expect(all(team).some((i) => i.id === horizonte && i.kind === "tarefa")).toBe(false);
    expect(all(team).some((i) => i.lead_id === s.lead.horizonte)).toBe(false);
    // Sem responsável: ninguém atende até ser distribuída.
    expect(has(team, "bloqueios", "sem_responsavel", s.lead.meta)).toBe(true);

    const ana = await day("ana", "?visao=equipe");
    expect(ana).toMatchObject({ view: "minha", team_available: false });
    expect(all(ana).some((i) => i.lead_id === s.lead.lima || i.lead_id === s.lead.horizonte)).toBe(false);

    for (const key of ["mara", "bia"]) expect(Object.values((await day(key, "?visao=equipe")).totals).reduce((a, b) => a + b, 0), key).toBe(0);
  });

  it("venda sem implantação concluída aparece em bloqueios para o consultor", async () => {
    expect(has(await day("caio"), "bloqueios", "implantacao", s.sale.direct)).toBe(true);
    expect(has(await day("ana"), "bloqueios", "implantacao", s.sale.direct)).toBe(false);
  });

  it("o total do cartão abre a lista com os mesmos itens, em páginas", async () => {
    const ids: number[] = [];
    for (let i = 1; i <= 30; i++) ids.push(await task("duda", `Lote ${i}`, `2020-02-${String((i % 27) + 1).padStart(2, "0")}T09:00`));
    const queue = await day("duda");
    const first = await day("duda", "?secao=atrasadas");
    const second = await day("duda", "?secao=atrasadas&pagina=2");
    const total = queue.totals.atrasadas!;
    expect(first.totals.atrasadas).toBe(total);
    expect(first.items.atrasadas).toHaveLength(25);
    expect(second.items.atrasadas).toHaveLength(total - 25);
    const listed = [...first.items.atrasadas!, ...second.items.atrasadas!].map((i) => i.id);
    expect(new Set(listed).size).toBe(total);
    expect(listed).toEqual(expect.arrayContaining(ids));
    expect(queue.items.atrasadas!.map((i) => i.id)).toEqual(listed.slice(0, 5));
  });
});
