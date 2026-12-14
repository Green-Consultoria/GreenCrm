/** G18 · Ficha: cada aba recebe só o seu conjunto; o resumo diz a última conversa e o que vem a seguir. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "ana", "lia"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => t.close());

const open = async (key: string, query = "") => {
  const response = await who[key]!.get(`/api/leads/${s.lead.souza}${query}`);
  expect(response.status).toBe(200);
  return response.body;
};
const SETS = ["contacts", "lives", "quotes", "sales", "commissions", "interactions", "tasks", "audit"] as const;

describe("G18 · ficha do cliente", () => {
  it("cada aba traz só o que é dela; sem aba, a ficha inteira", async () => {
    await who.ana!.post(`/api/leads/${s.lead.souza}/lives`, { name: "Dependente", age: 7 });
    await who.ana!.post(`/api/leads/${s.lead.souza}/interactions`, { subject: "Conversa inicial" });
    await who.ana!.post(`/api/leads/${s.lead.souza}/tasks`, { title: "Ligar de volta", due_date: "2020-01-02T10:00" });

    const whole = await open("ana");
    expect([whole.contacts.length, whole.lives.length, whole.tasks.length].every((n) => n > 0)).toBe(true);
    expect(whole.client).not.toBeNull();

    for (const [tab, set] of [["contacts", "contacts"], ["lives", "lives"], ["history", "interactions"], ["tasks", "tasks"]] as const) {
      const body = await open("ana", `?aba=${tab}`);
      expect(body[set].length, tab).toBeGreaterThan(0);
      for (const other of SETS.filter((name) => name !== set)) expect(body[other], `${tab}: ${other}`).toEqual([]);
      expect(body.client, tab).toBeNull();
      expect(body.tab).toBe(tab);
    }
    const summary = await open("ana", "?aba=summary");
    for (const name of SETS) expect(summary[name], name).toEqual([]);
  });

  it("a próxima ação é a tarefa aberta; sem tarefa, o retorno marcado; a última conversa ignora registros do sistema", async () => {
    let body = await open("ana", "?aba=summary");
    expect(body.summary.next_action).toMatchObject({ title: "Ligar de volta", overdue: true });
    expect(body.summary.last_interaction.subject).toBe("Conversa inicial");

    const tasks = (await open("ana", "?aba=tasks")).tasks as { id: number }[];
    for (const task of tasks) await who.ana!.post(`/api/tasks/${task.id}/status`, { status: "concluida" });
    await who.ana!.post(`/api/leads/${s.lead.souza}/interactions`, { subject: "Combinado novo retorno", next_followup_at: "2035-03-04T15:00" });
    // Uma mudança de status gera registro do sistema, que não conta como conversa.
    const status = (await who.ana!.get("/api/lookups")).body.statuses.find((item: any) => item.title === "Negociação");
    expect((await who.ana!.post("/api/kanban/move", { lead_id: s.lead.souza, status_id: status.id })).status).toBe(200);

    body = await open("ana", "?aba=summary");
    expect(body.summary.next_action).toMatchObject({ title: "Retorno marcado", overdue: false });
    expect(body.summary.next_action.due).toContain("2035-03-04");
    expect(body.summary.last_interaction.subject).toBe("Combinado novo retorno");
  });

  it("quem não vê comissões não as recebe nem pedindo a aba", async () => {
    const body = await open("ana", "?aba=commissions");
    expect(body.access.commissions).toBe(false);
    expect(body.commissions).toEqual([]);
    expect((await who.ana!.get(`/api/leads/${s.lead.souza}?aba=audit`)).body.audit).toEqual([]);
    expect((await who.ana!.get(`/api/leads/${s.lead.lima}?aba=history`)).status).toBe(404);
  });
});
