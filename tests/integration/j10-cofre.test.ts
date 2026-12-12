import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createVaultCipher, passwords } from "@green/db";
import { buildApp } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { createTestApp, VAULT_KEY_1, VAULT_KEY_2, type Session, type TestApp } from "../support/app";

const SECRET = "S3nha-Artificial!ção";
let t: TestApp;
let admin: Session;
let id: number;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
});
afterAll(async () => t.close());

const stored = async (vaultId: number) => (await t.owner.one("select * from green.password_vault where id=$1", [vaultId]))!;

describe("J10 · cofre", () => {
  it("grava cifrado, com nonce único, e não devolve a senha em nenhuma listagem", async () => {
    expect((await admin.post("/api/passwords", { password: SECRET })).body.message).toBe("Informe o nome do acesso.");
    const created = await admin.post("/api/passwords", { title: "Portal Operadora", category: "Operadora", system_url: "portal.example.test", login_username: "green", password: SECRET });
    expect(created.body).toMatchObject({ success: true, message: "Acesso salvo." });
    id = created.body.id;
    const second = (await admin.post("/api/passwords", { title: "Outro acesso", password: SECRET, visibility_scope: "private" })).body.id;

    const [a, b] = [await stored(id), await stored(second)];
    expect(a.encrypted_password).toMatch(/^gv1:1:/);
    expect(a.encrypted_password).not.toContain(SECRET);
    expect(a.encrypted_password).not.toBe(b.encrypted_password);
    expect(a.owner_user_id).toBe(admin.id);

    for (const url of ["/api/passwords", "/api/passwords?search=portal", `/api/passwords/${id}`]) {
      const text = JSON.stringify((await admin.get(url)).body);
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("gv1:");
    }
    expect((await admin.get("/api/passwords?category=Operadora")).body.data).toMatchObject([{ title: "Portal Operadora", has_password: true, visibility_scope: "team" }]);
    expect((await admin.get("/api/passwords/options")).body.categories).toEqual(["Operadora"]);
  });

  it("revela sem cache, registra a cópia e não deixa segredo na auditoria", async () => {
    const login = await t.app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "admin@example.test", password: "senha-de-teste-123" } });
    const response = await t.app.inject({ method: "POST", url: `/api/passwords/${id}/reveal`, headers: { authorization: `Bearer ${login.json().token}` }, payload: {} });
    expect(response.json()).toEqual({ success: true, password: SECRET });
    expect(response.headers["cache-control"]).toBe("no-store");
    await admin.post(`/api/passwords/${id}/copy`);

    const logs = await t.owner.query("select action, old_data, new_data from green.audit_logs where entity_type='password_vault' and entity_id=$1 order by id", [id]);
    expect(logs.map((l) => l.action)).toEqual(["created", "reveal", "copy"]);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  it("editar com a senha em branco mantém a atual; informar outra troca", async () => {
    const before = (await stored(id)).encrypted_password;
    await admin.post("/api/passwords", { id, title: "Portal Novo Nome", password: "" });
    expect((await stored(id)).encrypted_password).toBe(before);
    await admin.post("/api/passwords", { id, title: "Portal Novo Nome", password: "outra-senha" });
    expect((await admin.post(`/api/passwords/${id}/reveal`)).body.password).toBe("outra-senha");
    expect((await admin.post("/api/passwords", { id: 999999, title: "x" })).status).toBe(404);
  });

  it("separa ver, administrar e revelar; revelar é estrito", async () => {
    const reader = await t.login({ email: "leitor@example.test", permissions: {} }); // nunca configurado
    expect((await reader.get("/api/passwords")).status).toBe(200);
    expect((await reader.post("/api/passwords", { title: "y" })).status).toBe(200);
    const denied = await reader.post(`/api/passwords/${id}/reveal`);
    expect(denied.body).toEqual({ success: false, message: "Sem permissão para revelar senha." });
    expect((await reader.post(`/api/passwords/${id}/copy`)).status).toBe(403);

    const viewer = await t.login({ email: "soolha@example.test", permissions: { green_crm_view_passwords: "1", green_crm_manage_passwords: "" } });
    expect((await viewer.post("/api/passwords", { title: "y" })).body.message).toBe("Sem permissão para gerenciar senhas.");
    expect((await viewer.del(`/api/passwords/${id}`)).body.message).toBe("Sem permissão.");
    expect((await viewer.get(`/api/passwords/${id}`)).status).toBe(403);

    const nobody = await t.login({ email: "semcofre@example.test" }); // negado explicitamente
    expect((await nobody.get("/api/passwords")).status).toBe(403);
    expect((await nobody.post(`/api/passwords/${id}/reveal`)).status).toBe(403);
  });

  it("chave errada ou registro trocado não revela, e a rotação mantém a leitura", async () => {
    const owner = t.owner;
    const oldKey = createVaultCipher(`1:${VAULT_KEY_1}`)!;
    const onlyNew = createVaultCipher(`2:${VAULT_KEY_2}`)!;
    const both = createVaultCipher(`1:${VAULT_KEY_1},2:${VAULT_KEY_2}`)!;
    const value = (await stored(id)).encrypted_password;
    expect(oldKey.decrypt(value, id)).toBe("outra-senha");
    expect(oldKey.decrypt(value, id + 1)).toBeNull(); // cifra copiada para outro registro
    expect(onlyNew.decrypt(value, id)).toBeNull();
    await expect(passwords.revealPassword(owner, onlyNew, { id: 1, isAdmin: true }, id)).rejects.toThrow("Não foi possível descriptografar a senha.");

    expect(await passwords.rotateVault(t.owner, onlyNew)).toMatchObject({ rotated: 0, unreadable: 2 });
    expect((await stored(id)).encrypted_password).toBe(value);
    expect(await passwords.rotateVault(t.owner, both)).toMatchObject({ total: 2, rotated: 2, unreadable: 0 });
    expect((await stored(id)).encrypted_password).toMatch(/^gv1:2:/);
    expect(onlyNew.decrypt((await stored(id)).encrypted_password, id)).toBe("outra-senha");
  });

  it("sem chave configurada lista, mas não grava nem revela", async () => {
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789" });
    const app = await buildApp({ db: t.apiDb, config });
    const headers = { authorization: `Bearer ${admin.token}` };
    expect((await app.inject({ method: "GET", url: "/api/passwords", headers })).statusCode).toBe(200);
    const saved = await app.inject({ method: "POST", url: "/api/passwords", headers, payload: { title: "z", password: "a" } });
    expect(saved.json().message).toContain("Falha ao criptografar a senha.");
    expect((await app.inject({ method: "POST", url: `/api/passwords/${id}/reveal`, headers, payload: {} })).statusCode).toBe(422);
    await app.close();
    expect(() => loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "x".repeat(32), VAULT_KEYS: "1:curta" })).toThrow(/VAULT_KEYS/);
  });

  it("exclui logicamente e registra", async () => {
    expect((await admin.del(`/api/passwords/${id}`)).body.message).toBe("Acesso removido.");
    expect((await admin.del(`/api/passwords/${id}`)).body.message).toBe("Acesso inválido.");
    expect((await stored(id)).deleted).toBe(true);
    expect((await admin.post(`/api/passwords/${id}/reveal`)).status).toBe(404);
  });

  it("não escreve senha, token nem parâmetros de busca nos logs", async () => {
    const lines: string[] = [];
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789", VAULT_KEYS: `1:${VAULT_KEY_1}` });
    const app = await buildApp({ db: t.apiDb, config, logger: true, logStream: { write: (line) => void lines.push(line) } });
    const login = await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "admin@example.test", password: "senha-de-teste-123" } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    await app.inject({ method: "POST", url: "/api/passwords", headers, payload: { title: "Com log", password: SECRET } });
    await app.inject({ method: "POST", url: `/api/passwords/${id}/reveal`, headers, payload: {} });
    await app.inject({ method: "GET", url: "/api/passwords?search=termo-pesquisado", headers });
    await app.inject({ method: "POST", url: "/api/passwords", headers, payload: { title: "x".repeat(5000), password: SECRET } }); // recusado pelo banco
    await app.close();

    const log = lines.join("");
    expect(log).toContain(`/api/passwords/${id}/reveal`);
    for (const secret of [SECRET, "senha-de-teste-123", login.json().token, "termo-pesquisado"]) expect(log).not.toContain(secret);
  });
});
