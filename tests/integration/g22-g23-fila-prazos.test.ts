/** G22 (fila e rodízio) e G23 (prazo do primeiro contato no expediente). */
import { distribution, findSessionUser, meta, myDay } from "@green/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";
import { fakeLead } from "../support/graph";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
const ALWAYS = { weekdays: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "23:59", holidays: "", firstContactHours: 2 };

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "bruno"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => t.close());

const viewer = async (key: string) => (await findSessionUser(t.apiDb, { provider: "local", subject: String(s.id[key]), issuedAt: Math.floor(Date.now() / 1000) }))!;
let next = 720000000000000;
const arrive = async (name: string) => {
  const id = String(++next);
  await meta.processLead(t.workerDb, fakeLead(id, { full_name: name, phone_number: `1196${id.slice(-7)}` }), 0);
  return (await t.owner.one("select green_lead_id as lead from green.meta_raw_leads where facebook_lead_id=$1", [id]))!.lead as number;
};
const ownerOf = async (lead: number) => (await t.owner.one("select owner_id from green.leads where id=$1", [lead]))!.owner_id as number | null;
const transfersOf = async (lead: number) => t.owner.query("select to_user_id, created_by, reason from green.lead_transfers where lead_id=$1 order by id", [lead]);
const queued = async (key: string) => ((await who[key]!.get("/api/distribution/queue?tamanho=100")).body.data as any[]).map((r) => r.id as number);
const open = async (user: string) =>
  (await t.owner.one(
    `select count(*) as n from green.leads l left join green.lead_statuses st on st.id=l.status_id
      where l.owner_id=$1 and not l.deleted and not coalesce(st.is_final or st.is_won or st.is_lost, false)`,
    [s.id[user]],
  ))!.n as number;
const team = async (data: Record<string, unknown>) => who.admin!.post("/api/teams", { id: s.team.Norte, name: "Equipe Norte", ...data });
const membership = async (user: string) => (await t.owner.one("select id from green.team_members where profile_id=$1 and valid_until is null", [s.id[user]]))!.id as number;

describe("G23 · expediente e prazo do primeiro contato", () => {
  it("só quem configura grava o calendário, e o que não fecha é recusado", async () => {
    for (const key of ["ana", "lia"]) expect((await who[key]!.post("/api/settings/deadlines", ALWAYS)).status, key).toBe(403);
    expect((await who.admin!.post("/api/settings/deadlines", { ...ALWAYS, start: "18:00", end: "09:00" })).body.message).toBe("O expediente precisa começar antes de terminar.");
    const saved = await who.admin!.post("/api/settings/deadlines", { weekdays: [5, 1, 2, 3, 4], start: "09:00", end: "18:00", holidays: "14/12/2026\n25/12/2026", firstContactHours: "2" });
    expect(saved.status).toBe(200);
    expect((await who.ana!.get("/api/settings/deadlines")).body.data).toEqual({
      weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: ["2026-12-14", "2026-12-25"], firstContactHours: 2,
    });
    expect(await t.owner.query("select 1 from green.audit_logs where action='deadlines_saved' and user_id=$1", [s.id.admin])).toHaveLength(1);
  });

  it("quem chega fora do expediente segue o calendário, e aviso automático não conta como contato", async () => {
    const lead = await arrive("Noemi Sexta");
    // Sexta à noite, com feriado na segunda.
    await t.owner.query("update green.leads set created_at='2026-12-11 22:00:00' where id=$1", [lead]);
    const preview = (await who.lia!.get(`/api/leads/${lead}/transfer`)).body;
    expect((await who.lia!.post(`/api/leads/${lead}/transfer`, { owner_id: s.id.ana, reason: "Plantão", version: preview.version })).status).toBe(200);

    const item = async (at: string) => ((await myDay(t.apiDb, await viewer("ana"), { secao: "novos" }, at)).items.novos as any[]).filter((i) => i.id === lead);
    // A transferência gerou interação de sistema: o lead continua esperando a primeira conversa.
    expect(await item("2026-12-15 10:00:00")).toMatchObject([{ contact_due: "2026-12-15 11:00:00", contact_overdue: false }]);
    expect(await item("2026-12-15 12:00:00")).toMatchObject([{ contact_due: "2026-12-15 11:00:00", contact_overdue: true }]);
    // Atualizar a oportunidade não cria outro aviso.
    await t.owner.query("update green.leads set notes='Atualizada' where id=$1", [lead]);
    expect(await item("2026-12-15 12:00:00")).toHaveLength(1);
    const before = (await who.ana!.get(`/api/leads/${lead}`)).body.summary.first_contact;
    expect(before).toMatchObject({ at: null, due: "2026-12-15 11:00:00" });

    expect((await who.ana!.post(`/api/leads/${lead}/interactions`, { subject: "Ligação", description: "Atendeu" })).status).toBe(200);
    expect(await item("2026-12-15 12:00:00")).toEqual([]);
    const after = (await who.ana!.get(`/api/leads/${lead}`)).body.summary.first_contact;
    expect(after.at).toBeTruthy();
    expect(after).toMatchObject({ due: null, overdue: false });
  });
});

describe("G22 · fila e rodízio", () => {
  beforeAll(async () => {
    expect((await who.admin!.post("/api/settings/deadlines", ALWAYS)).status).toBe(200);
  });

  it("sem rodízio ligado, vale a fila manual, com motivo e responsável pela escolha", async () => {
    const lead = await arrive("Olga Fila");
    expect(await queued("lia")).toContain(lead);
    const refused = await who.lia!.post("/api/distribution/rotate");
    expect([refused.status, refused.body.message]).toEqual([400, "Nenhuma equipe sua usa rodízio. Distribua pela fila."]);
    expect(await ownerOf(lead)).toBeNull();

    // Duas pessoas confirmam a mesma janela: só a primeira vale.
    const { version } = (await who.lia!.get(`/api/leads/${lead}/transfer`)).body;
    const both = await Promise.all([
      who.lia!.post(`/api/leads/${lead}/transfer`, { owner_id: s.id.ana, reason: "Indicação", version }),
      who.admin!.post(`/api/leads/${lead}/transfer`, { owner_id: s.id.caio, reason: "Região", version }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const log = await transfersOf(lead);
    expect(log).toHaveLength(1);
    expect(log[0]!.to_user_id).toBe(await ownerOf(lead));
    expect([s.id.lia, s.id.admin]).toContain(log[0]!.created_by);
  });

  it("rodízio entrega a quem tem menos, sem entregar em dobro quando pedem juntos", async () => {
    await t.owner.query("update green.leads set owner_id=$1 where owner_id is null", [s.id.caio]);
    expect((await team({ rotation: 1, load_limit: 50 })).status).toBe(200);
    const fresh = [await arrive("Pedro Um"), await arrive("Quitéria Dois"), await arrive("Rui Três")];
    const before = { ana: await open("ana"), caio: await open("caio") };
    const lighter = before.ana <= before.caio ? "ana" : "caio";

    const results = await Promise.all([who.lia!.post("/api/distribution/rotate"), who.admin!.post("/api/distribution/rotate")]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results.reduce((sum, r) => sum + r.body.assigned, 0)).toBe(3);
    for (const lead of fresh) {
      const log = await transfersOf(lead);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ reason: "Rodízio da Equipe Norte", to_user_id: await ownerOf(lead) });
    }
    expect(await ownerOf(fresh[0]!)).toBe(s.id[lighter]);
    const after = { ana: await open("ana"), caio: await open("caio") };
    expect(after.ana + after.caio).toBe(before.ana + before.caio + 3);
    expect(Math.abs(after.ana - after.caio)).toBeLessThanOrEqual(Math.max(Math.abs(before.ana - before.caio) - 3, 1));
  });

  it("quem está indisponível sai da vez; só a gerência da equipe muda isso", async () => {
    const ana = await membership("ana");
    expect((await who.bruno!.post(`/api/distribution/members/${ana}`, { available: 0 })).status).toBe(404);
    expect((await who.ana!.post(`/api/distribution/members/${ana}`, { available: 0 })).status).toBe(403);
    expect((await who.lia!.post(`/api/distribution/members/${ana}`, { available: 0 })).status).toBe(200);
    const view = (await who.lia!.get("/api/distribution")).body;
    expect(view.teams[0].members.map((m: any) => [m.name.split(" ")[0], m.available])).toEqual([["Ana", false], ["Caio", true]]);
    const lead = await arrive("Sara Quatro");
    expect((await who.lia!.post("/api/distribution/rotate")).body).toMatchObject({ assigned: 1, waiting: 0, message: "1 oportunidade distribuída." });
    expect(await ownerOf(lead)).toBe(s.id.caio);
    expect((await who.lia!.post(`/api/distribution/members/${ana}`, { available: 1 })).status).toBe(200);
  });

  it("no limite de carga ou fora do expediente, a oportunidade continua na fila", async () => {
    const lead = await arrive("Tito Cinco");
    expect((await team({ load_limit: 1 })).status).toBe(200);
    expect((await who.lia!.post("/api/distribution/rotate")).body).toMatchObject({ assigned: 0, waiting: 1, message: "0 oportunidades distribuídas. 1 segue na fila." });
    expect((await team({ load_limit: 50 })).status).toBe(200);
    // Domingo, com o expediente de dias úteis.
    await who.admin!.post("/api/settings/deadlines", { ...ALWAYS, weekdays: [1, 2, 3, 4, 5] });
    await expect(distribution.rotate(t.apiDb, await viewer("lia"), "2026-12-13 10:00:00")).rejects.toThrow("Fora do expediente");
    expect(await ownerOf(lead)).toBeNull();
    expect(await queued("lia")).toContain(lead);
    // Desligar o rodízio não mexe na fila.
    expect((await team({ rotation: 0 })).status).toBe(200);
    expect((await who.lia!.post("/api/distribution/rotate")).status).toBe(400);
    expect(await queued("lia")).toContain(lead);
  });
});
