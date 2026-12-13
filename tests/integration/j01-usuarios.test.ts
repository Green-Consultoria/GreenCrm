/** J01 · V43 e V53: usuários e as flags "Green CRM" e "Leads Facebook", antes geridas nos papéis do RISE. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERMISSION_KEYS } from "@green/domain";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let staff: Session;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  staff = await t.login({ email: "equipe@example.test", permissions: [...ALL_PERMISSION_KEYS] });
});
afterAll(async () => t.close());

const profile = async (email: string) => (await admin.get("/api/users")).body.data.find((u: any) => u.email === email);
const audits = async (id: number) =>
  (await t.owner.query("select action, old_data, new_data from green.audit_logs where entity_type='user' and entity_id=$1 order by id", [id])) as any[];
const signIn = async (email: string, password: string) => {
  const res = await t.app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email, password } });
  return { status: res.statusCode, token: res.json().token as string | undefined };
};
const as = async (token: string, method: "GET" | "POST", url: string, payload?: object) =>
  (await t.app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload })).statusCode;

describe("J01 · usuários e permissões", () => {
  it("é exclusivo de administrador, mesmo para quem tem todas as flags", async () => {
    expect((await staff.get("/api/users")).status).toBe(403);
    expect((await staff.post("/api/users", { first_name: "X", email: "x@example.test" })).status).toBe(403);
    expect((await staff.post(`/api/users/${admin.id}/revoke`)).status).toBe(403);
    expect((await t.app.inject({ method: "GET", url: "/api/users" })).statusCode).toBe(401);
  });

  it("cria com todas as flags explícitas, sem expor senha, e elas valem na API", async () => {
    const created = await admin.post("/api/users", { first_name: "Nina", last_name: "Nova", email: "Nina@Example.test", password: PASSWORD, permissions: ["green_crm_view", "chave_inventada"] });
    expect(created.body).toMatchObject({ success: true, message: "Usuário salvo." });

    const row = await profile("nina@example.test");
    expect(Object.keys(row.permissions).sort()).toEqual([...ALL_PERMISSION_KEYS].sort());
    expect(row.permissions.green_crm_view).toBe("1");
    expect(row.permissions.green_crm_manage_leads).toBe("");
    expect(JSON.stringify((await admin.get("/api/users")).body)).not.toMatch(/password_hash|scrypt|argon/);

    const { token } = await signIn("nina@example.test", PASSWORD);
    // Flag negada explicitamente bloqueia onde o legado confere (ver D-005 para as que ele não confere).
    expect(await as(token!, "GET", "/api/tasks")).toBe(200);
    expect(await as(token!, "POST", "/api/ads/campaign", { name: "Sem permissão" })).toBe(403);
    expect(await as(token!, "GET", "/api/passwords")).toBe(403);
    expect((await audits(row.id)).map((a) => a.action)).toEqual(["user_created", "password_set"]);
    expect(JSON.stringify(await audits(row.id))).not.toContain(PASSWORD);
  });

  it("audita somente o que mudou", async () => {
    const row = await profile("nina@example.test");
    const same = { ...row, permissions: ["green_crm_view"] };
    await admin.post("/api/users", same);
    expect(await audits(row.id)).toHaveLength(2);

    await admin.post("/api/users", { ...same, permissions: ["green_crm_view", "green_crm_manage_leads"] });
    const last = (await audits(row.id)).at(-1)!;
    expect(last.action).toBe("user_updated");
    expect(JSON.stringify(last.new_data)).toContain("green_crm_manage_leads");
    expect(Object.keys(typeof last.new_data === "string" ? JSON.parse(last.new_data) : last.new_data)).toEqual(["permissions"]);
  });

  it("valida os dados, desfaz tudo se a senha for curta e não deixa o administrador se trancar fora", async () => {
    const fail = async (data: Record<string, unknown>, message: string) => {
      const res = await admin.post("/api/users", { first_name: "Zeca", email: "zeca@example.test", ...data });
      expect([res.status >= 400, res.body.message]).toEqual([true, message]);
    };
    await fail({ first_name: "" }, "Informe o nome.");
    await fail({ email: "sem-arroba" }, "Informe um e-mail válido.");
    await fail({ email: "EQUIPE@example.test" }, "Já existe um usuário com este e-mail.");
    await fail({ auth_user_id: "abc" }, "O identificador do Supabase Auth deve ser um UUID.");
    await fail({ password: "curta" }, "A senha precisa de pelo menos 10 caracteres.");
    expect(await profile("zeca@example.test")).toBeUndefined();

    const me = await profile("admin@example.test");
    await fail({ id: me.id, email: me.email, is_admin: 0 }, "Você não pode remover o próprio acesso de administrador.");
    await fail({ id: me.id, email: me.email, is_admin: 1, status: "inactive" }, "Você não pode remover o próprio acesso de administrador.");

    const uuid = "11111111-2222-3333-4444-555555555555";
    await admin.post("/api/users", { first_name: "Um", email: "um@example.test", auth_user_id: uuid });
    await fail({ email: "dois@example.test", auth_user_id: uuid }, "Esta conta de acesso já está ligada a outro usuário.");
  });

  it("encerrar sessões e desativar valem na operação seguinte", async () => {
    const row = await profile("nina@example.test");
    const first = (await signIn("nina@example.test", PASSWORD)).token!;
    expect(await as(first, "GET", "/api/me")).toBe(200);
    expect((await admin.post(`/api/users/${row.id}/revoke`)).body.message).toBe("Sessões encerradas.");
    expect(await as(first, "GET", "/api/me")).toBe(403);
    expect((await audits(row.id)).at(-1)!.action).toBe("sessions_revoked");

    await admin.post("/api/users", { ...row, permissions: [], status: "inactive" });
    expect((await signIn("nina@example.test", PASSWORD)).status).toBe(401);
    expect(await as(staff.token!, "GET", "/api/me")).toBe(200);
  });
});
