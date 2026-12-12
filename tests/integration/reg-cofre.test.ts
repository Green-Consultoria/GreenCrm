/** Regressão da correção D-017: senha privada só para o responsável e quem ele autorizar. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let owner: Session;
let other: Session;
let id: number;

const VAULT = ["green_crm_view", "green_crm_view_passwords", "green_crm_manage_passwords", "green_crm_reveal_passwords"];

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  owner = await t.login({ email: "dona@example.test", permissions: VAULT });
  other = await t.login({ email: "colega@example.test", permissions: VAULT });
  id = (await owner.post("/api/passwords", { title: "Portal pessoal", category: "Particular", password: "segredo-da-dona", visibility_scope: "private" })).body.id;
});
afterAll(async () => t.close());

const titles = async (s: Session, query = "") => (await s.get(`/api/passwords${query}`)).body.data.map((r: any) => r.title);
const everything = async (s: Session) => [
  (await s.get(`/api/passwords/${id}`)).status,
  (await s.post(`/api/passwords/${id}/reveal`)).status,
  (await s.post(`/api/passwords/${id}/copy`)).status,
  (await s.post("/api/passwords", { id, title: "Tomado", visibility_scope: "team" })).status,
  (await s.del(`/api/passwords/${id}`)).status,
];

describe("D-017 · acesso privado do cofre", () => {
  it("para quem não foi autorizado, inclusive o administrador, o registro não existe", async () => {
    for (const person of [other, admin]) {
      expect(await titles(person)).toEqual([]);
      expect(await titles(person, `?owner_user_id=${owner.id}&search=Portal`)).toEqual([]);
      expect((await person.get("/api/passwords/options")).body.categories).toEqual([]);
      expect(await everything(person)).toEqual([404, 404, 404, 404, 400]);
    }
    expect(await titles(owner)).toEqual(["Portal pessoal"]);
    expect((await owner.post(`/api/passwords/${id}/reveal`)).body.password).toBe("segredo-da-dona");
  });

  it("quem foi autorizado abre e edita o conteúdo, mas não muda o compartilhamento nem exclui", async () => {
    expect((await owner.post("/api/passwords", { id, title: "Portal pessoal", authorized_ids: [other.id] })).status).toBe(200);
    expect(await titles(other)).toEqual(["Portal pessoal"]);
    expect((await other.post(`/api/passwords/${id}/reveal`)).body.password).toBe("segredo-da-dona");

    const record = (await other.get(`/api/passwords/${id}`)).body.data;
    expect([record.can_share, record.can_delete, record.authorized_ids]).toEqual([false, false, undefined]);
    for (const change of [{ visibility_scope: "team" }, { owner_user_id: other.id }, { authorized_ids: [admin.id] }]) {
      expect((await other.post("/api/passwords", { id, title: "Portal pessoal", ...change })).status).toBe(403);
    }
    expect((await other.del(`/api/passwords/${id}`)).status).toBe(403);
    // Editar sem mandar visibilidade nem responsável mantém os dois.
    expect((await other.post("/api/passwords", { id, title: "Portal pessoal (novo nome)" })).status).toBe(200);
    expect((await owner.get(`/api/passwords/${id}`)).body.data).toMatchObject({ visibility_scope: "private", owner_user_id: owner.id, authorized_ids: [other.id] });
    expect(await titles(admin)).toEqual([]);
  });

  it("revogar a autorização fecha o acesso de novo", async () => {
    await owner.post("/api/passwords", { id, title: "Portal pessoal", authorized_ids: [] });
    expect(await everything(other)).toEqual([404, 404, 404, 404, 400]);
    expect((await t.owner.one("select count(*)::int as n from green.password_vault_access where vault_id=$1", [id]))!.n).toBe(0);
  });

  it("colega não toma um acesso da equipe tornando-se dono para depois fechar", async () => {
    const team = (await owner.post("/api/passwords", { title: "Operadora", password: "x-compartilhado" })).body.id;
    expect((await other.post("/api/passwords", { id: team, title: "Operadora", owner_user_id: other.id })).status).toBe(403);
    expect((await other.post("/api/passwords", { id: team, title: "Operadora", visibility_scope: "private" })).status).toBe(403);
    expect((await other.post("/api/passwords", { id: team, title: "Operadora 2" })).status).toBe(200);
    // O administrador ainda pode reatribuir o que é da equipe.
    expect((await admin.post("/api/passwords", { id: team, title: "Operadora 2", owner_user_id: other.id })).status).toBe(200);
    expect((await admin.post("/api/passwords", { id: team, title: "Operadora 2", owner_user_id: 999999 })).status).toBe(400);
  });

  it("autorização não dispensa a permissão de revelar", async () => {
    const viewer = await t.login({ email: "sorever@example.test", permissions: ["green_crm_view", "green_crm_view_passwords"] });
    await owner.post("/api/passwords", { id, title: "Portal pessoal", authorized_ids: [viewer.id] });
    expect(await titles(viewer)).toContain("Portal pessoal");
    expect((await viewer.post(`/api/passwords/${id}/reveal`)).status).toBe(403);
    expect((await viewer.post("/api/passwords", { id, title: "x" })).status).toBe(403);
  });
});
