/** D-005 e D-021: toda rota tem regra, toda permissão bloqueia de verdade, e o cargo vale com exceções por pessoa. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERMISSION_KEYS, type PermissionKey } from "@green/domain";
import { ACCESS, guardRoutes } from "../../apps/api/src/access";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
});
afterAll(async () => t.close());

/** Parâmetros que não existem: interessa só se a porta abre, não o que há atrás dela. */
const concrete = (url: string) => url.replace(":kind", "campaign").replace(":previewId", "nao-existe").replace(":id", "999999");
const rules = Object.entries(ACCESS).map(([key, rule]) => ({ key, ...rule }));
const call = async (session: Session, key: string) => {
  const [method, url] = key.split(" ") as ["GET" | "POST" | "DELETE", string];
  const path = concrete(url);
  const response = method === "GET" ? await session.get(path) : method === "DELETE" ? await session.del(path) : await session.post(path, {});
  return response.status;
};

describe("acesso às rotas", () => {
  it("rota sem regra impede a API de subir", () => {
    let register!: (route: { method: string | string[]; url: string }) => void;
    guardRoutes({ addHook: (_name: string, hook: typeof register) => (register = hook) } as never);
    expect(() => register({ method: "GET", url: "/api/rota-nova" })).toThrow("Rota sem regra de acesso: GET /api/rota-nova");
    expect(() => register({ method: ["GET", "HEAD"], url: "/api/me" })).not.toThrow();
  });

  it("toda regra corresponde a uma rota existente", () => {
    for (const { key } of rules) {
      const [method, url] = key.split(" ") as ["GET", string];
      expect([key, t.app.hasRoute({ method, url })]).toEqual([key, true]);
    }
  });

  it("sem nenhuma permissão, só a própria sessão responde", async () => {
    const nobody = await t.login({ email: "nada@example.test" });
    for (const rule of rules) {
      const status = await call(nobody, rule.key);
      expect([rule.key, status === 403]).toEqual([rule.key, rule.key !== "GET /api/me"]);
    }
  });

  it("cada permissão exigida é exigida de verdade: tirar só ela fecha a rota, ter só as exigidas abre", async () => {
    const without = new Map<PermissionKey, Session>();
    for (const key of ALL_PERMISSION_KEYS) without.set(key, await t.login({ email: `sem-${key}@example.test`, permissions: ALL_PERMISSION_KEYS.filter((k) => k !== key) }));
    const exact = new Map<string, Session>();

    for (const rule of rules.filter((r) => r.needs.length)) {
      for (const needed of rule.needs) expect([rule.key, needed, await call(without.get(needed)!, rule.key)]).toEqual([rule.key, needed, 403]);
      const signature = [...rule.needs].sort().join();
      if (!exact.has(signature)) exact.set(signature, await t.login({ email: `so-${exact.size}@example.test`, permissions: [...rule.needs] }));
      expect([rule.key, (await call(exact.get(signature)!, rule.key)) === 403]).toEqual([rule.key, false]);
    }
  });

  it("rotas de administrador recusam quem tem todas as permissões", async () => {
    const everything = await t.login({ email: "tudo@example.test", permissions: [...ALL_PERMISSION_KEYS] });
    for (const rule of rules.filter((r) => r.admin)) expect([rule.key, await call(everything, rule.key)]).toEqual([rule.key, 403]);
  });
});

describe("cargos e exceções", () => {
  const createRole = async (name: string, permissions: PermissionKey[]) => (await admin.post("/api/roles", { name, permissions })).body.id as number;
  const person = async (email: string) => (await admin.get("/api/users")).body.data.find((u: any) => u.email === email);
  const save = (row: any, patch: Record<string, unknown>) => admin.post("/api/users", { id: row.id, first_name: row.first_name, email: row.email, status: "active", ...patch });

  it("valida o cargo, não repete nome e não remove cargo em uso", async () => {
    expect((await admin.post("/api/roles", { name: "  ", permissions: [] })).body.message).toBe("Informe o nome do cargo.");
    expect((await admin.post("/api/roles", { name: "Sem lista" })).body.message).toBe("Informe as permissões do cargo.");
    const id = await createRole("Consultor", ["green_crm_view"]);
    expect((await admin.post("/api/roles", { name: "CONSULTOR", permissions: [] })).body.message).toBe("Já existe um cargo com este nome.");
    const user = await t.login({ email: "com-cargo@example.test", roleId: id });
    expect((await admin.del(`/api/roles/${id}`)).body.message).toContain("Este cargo está em uso");
    expect((await save(await person("com-cargo@example.test"), { role_id: "" })).status).toBe(200);
    expect((await admin.del(`/api/roles/${id}`)).body.message).toBe("Cargo removido.");
    expect((await save(await person("com-cargo@example.test"), { role_id: id })).body.message).toBe("Cargo inválido.");
    expect(user.id).toBeGreaterThan(0);
  });

  it("o cargo dá a base, a exceção da pessoa vence, e mudar o cargo vale na hora", async () => {
    const id = await createRole("Vendedor", ["green_crm_view", "green_crm_manage_leads"]);
    const seller = await t.login({ email: "vendedor@example.test", roleId: id });
    const abilities = async () => (await seller.get("/api/me")).body.abilities;
    expect(await abilities()).toMatchObject({ viewCrm: true, manageLeads: true, manageSales: false, recalculateCommissions: false, metaView: false });

    const row = await person("vendedor@example.test");
    await save(row, { exceptions: { green_crm_manage_sales: "1", green_crm_manage_leads: "", inventada: "1" } });
    expect((await person("vendedor@example.test")).permissions).toEqual({ green_crm_manage_leads: "", green_crm_manage_sales: "1" });
    expect(await abilities()).toMatchObject({ manageLeads: false, manageSales: true });
    expect((await seller.post("/api/leads", { client_name: "Bloqueado" })).body.message).toBe("Sem permissão para gerenciar leads e tarefas.");

    await admin.post("/api/roles", { id, name: "Vendedor", permissions: ["green_crm_view", "green_meta_leads_view"] });
    expect(await abilities()).toMatchObject({ metaView: true, manageSales: true, manageLeads: false });

    // Pedido sem cargo nem exceções não mexe em nada.
    await save(row, {});
    expect(await person("vendedor@example.test")).toMatchObject({ role_id: id, permissions: { green_crm_manage_leads: "", green_crm_manage_sales: "1" } });
  });

  it("sair do cargo congela o que a pessoa podia e registra a troca", async () => {
    const id = await createRole("Apoio", ["green_crm_view", "green_crm_manage_leads"]);
    await t.login({ email: "apoio@example.test", roleId: id, permissions: { green_crm_view_passwords: "1" } });
    const row = await person("apoio@example.test");
    await save(row, { role_id: "" });
    const after = await person("apoio@example.test");
    expect(after.role_id).toBeNull();
    expect(Object.keys(after.permissions).sort()).toEqual([...ALL_PERMISSION_KEYS].sort());
    expect(ALL_PERMISSION_KEYS.filter((k) => after.permissions[k] === "1").sort()).toEqual(["green_crm_manage_leads", "green_crm_view", "green_crm_view_passwords"]);
    const log = await t.owner.one("select old_data, new_data from green.audit_logs where entity_type='user' and entity_id=$1 order by id desc limit 1", [row.id]);
    expect(JSON.stringify(log)).toContain("role_id");
  });
});
