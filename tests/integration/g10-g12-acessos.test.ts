/** G10/G12: histórico, último administrador, carimbo de acesso e cofre sem compartilhamento. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
});
afterAll(async () => t.close());

const profile = async (id: number) => (await admin.get("/api/users")).body.data.find((u: any) => u.id === id);
const activeAdmins = async () => (await t.owner.one("select count(*)::int as n from green.profiles where is_admin and status='active' and not deleted"))!.n as number;

describe("administradores", () => {
  it("dois rebaixamentos cruzados nunca deixam o sistema sem administrador", async () => {
    const first = await t.login({ email: "adm-um@example.test", isAdmin: true });
    const second = await t.login({ email: "adm-dois@example.test", isAdmin: true });
    await t.owner.exec("update green.profiles set is_admin=false where id=$1", [admin.id]);
    const demote = (who: Session, row: any) => who.post("/api/users", { id: row.id, first_name: row.first_name, email: row.email, status: "active", is_admin: 0, permissions: [] });
    const rows = await t.owner.query("select id, first_name, email from green.profiles where id in ($1,$2) order by id", [first.id, second.id]);
    const results = await Promise.all([demote(first, rows[1]), demote(second, rows[0])]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect([403, 409]).toContain(results.find((r) => r.status !== 200)!.status);
    expect(await activeAdmins()).toBe(1);
    await t.owner.exec("update green.profiles set is_admin=true where id=$1", [admin.id]);
  });
});

describe("mudança de acesso", () => {
  it("o carimbo da sessão muda com cargo, alcance e exceção, e fica igual sem mudança", async () => {
    const person = await t.login({ email: "carimbo@example.test", permissions: ["green_crm_view"], scopes: { carteira: "own" } });
    const stamp = async () => (await person.get("/api/me")).body.stamp as string;
    const initial = await stamp();
    expect(initial).toMatch(/^[0-9a-f]{16}$/);
    expect(await stamp()).toBe(initial);

    const row = await profile(person.id);
    await admin.post("/api/users", { id: row.id, first_name: row.first_name, email: row.email, status: "active", scopes: { carteira: "all" } });
    const widened = await stamp();
    expect(widened).not.toBe(initial);

    await admin.post(`/api/users/${person.id}/exceptions`, { kind: "permission", key: "green_crm_manage_leads", value: "1", reason: "Cobertura de férias" });
    expect(await stamp()).not.toBe(widened);
  });

  it("o histórico traz quem fez, em quem e o que mudou, sem segredos", async () => {
    const role = (await admin.post("/api/roles", { name: "Cargo do histórico", permissions: ["green_crm_view"] })).body.id;
    await admin.post("/api/users", { first_name: "Nova", last_name: "Pessoa", email: "historico@example.test", status: "active", role_id: role, password: "segredo-que-nao-aparece" });
    const res = await admin.get("/api/access/history");
    expect(res.status).toBe(200);
    const entries = res.body.data as any[];
    expect(entries.map((e) => e.action)).toEqual(expect.arrayContaining(["user_created", "password_set", "role_created", "access_exception_added"]));
    expect(entries.find((e) => e.action === "role_created")).toMatchObject({ subject_name: "Cargo do histórico", user_name: "admin" });
    expect(entries.find((e) => e.action === "user_created" && e.subject_name === "Nova Pessoa")).toBeTruthy();
    expect(JSON.stringify(entries)).not.toContain("segredo-que-nao-aparece");

    const outsider = await t.login({ email: "sem-historico@example.test", permissions: ["green_crm_view"] });
    expect((await outsider.get("/api/access/history")).status).toBe(403);
  });
});

describe("cofre", () => {
  it("administrador sem compartilhamento não vê nem revela a senha privada de outra pessoa", async () => {
    const owner = await t.login({ email: "dono-cofre@example.test", permissions: ["green_crm_view", "green_crm_view_passwords", "green_crm_manage_passwords", "green_crm_reveal_passwords"] });
    const id = (await owner.post("/api/passwords", { title: "Privada do dono", visibility_scope: "private", password: "so-do-dono" })).body.id;
    expect((await admin.get("/api/passwords")).body.data.map((p: any) => p.id)).not.toContain(id);
    for (const res of [await admin.get(`/api/passwords/${id}`), await admin.post(`/api/passwords/${id}/reveal`), await admin.post(`/api/passwords/${id}/copy`)]) {
      expect(res.status).toBe(404);
    }
  });
});
