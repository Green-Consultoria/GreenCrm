/** Publicação: versão do banco no /health e conferência pré-deploy (A10 da auditoria). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, listMigrations, pendingMigrations } from "@green/db";
import { buildApp } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { preflight, type Check } from "../../apps/api/src/preflight";
import { createTestApp, VAULT_KEY_1, VAULT_KEY_2, type TestApp } from "../support/app";

let t: TestApp;
let apiUrl: string;
let workerUrl: string;

beforeAll(async () => {
  t = await createTestApp();
  apiUrl = t.url.replace("postgres:postgres@", "api_login:api@");
  workerUrl = t.url.replace("postgres:postgres@", "worker_login:worker@");
});
afterAll(async () => t.close());

const env = (extra: Record<string, string> = {}) => ({
  NODE_ENV: "production", DATABASE_URL: apiUrl, AUTH_MODE: "supabase", SUPABASE_URL: "https://projeto.supabase.test", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste",
  VAULT_KEYS: `1:${VAULT_KEY_1}`, META_APP_SECRET: "s", META_WEBHOOK_VERIFY_TOKEN: "v", META_PAGE_ID: "1", META_PAGE_ACCESS_TOKEN: "p", ...extra,
});
const jwks = (async () => new Response(JSON.stringify({ keys: [{ kty: "EC" }] }))) as typeof fetch;
const failed = (checks: Check[]) => checks.filter((c) => c.level === "falha").map((c) => c.name);

describe("/health", () => {
  it("responde ok com o banco em dia e 503 quando falta migração", async () => {
    expect((await t.app.inject("/health")).json()).toEqual({ status: "ok" });
    const last = (await listMigrations()).at(-1)!;
    const row = (await t.owner.one("select checksum from green_migrations.applied where name=$1", [last]))!;
    await t.owner.query("delete from green_migrations.applied where name=$1", [last]);
    const outdated = await t.app.inject("/health");
    expect([outdated.statusCode, outdated.json()]).toEqual([503, { status: "outdated_database", pending: 1 }]);
    await t.owner.query("insert into green_migrations.applied (name, checksum) values ($1,$2)", [last, row.checksum]);
  });

  it("o worker também lê o registro, e sem acesso tudo conta como pendente", async () => {
    const files = await listMigrations();
    expect(await pendingMigrations(t.workerDb, files)).toEqual([]);
    await t.owner.query("revoke select on green_migrations.applied from green_worker");
    expect(await pendingMigrations(t.workerDb, files)).toEqual(files);
    await t.owner.query("grant select on green_migrations.applied to green_worker");
  });
});

describe("proxy do provedor", () => {
  it("só o salto da borda é aceito: o cliente não escolhe o próprio IP", async () => {
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789" });
    const app = await buildApp({ db: t.apiDb, config });
    app.get("/__ip", async (request) => request.ip);
    const response = await app.inject({ url: "/__ip", headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.7" } });
    expect(response.body).toBe("198.51.100.7");
    await app.close();
  });
});

describe("conferência pré-deploy", () => {
  it("sem administrador ligado ao Supabase, falha; com ele, passa inteira", async () => {
    expect(failed(await preflight(env(), jwks))).toEqual(["há um administrador que consegue entrar"]);
    await t.owner.query("insert into green.profiles (email, first_name, is_admin, auth_user_id) values ('a@example.test', 'A', true, gen_random_uuid())");
    const checks = await preflight(env({ WORKER_DATABASE_URL: workerUrl }), jwks);
    expect(checks.filter((c) => c.level !== "ok")).toEqual([]);
    expect(checks.map((c) => c.name)).toContain("RLS ligada em todas as tabelas");
  });

  it("acusa o dono do banco, o login trocado, a chave errada do cofre e o Supabase sem chaves", async () => {
    expect(failed(await preflight(env({ DATABASE_URL: t.url }), jwks))).toEqual(["login postgres é restrito"]);
    expect(failed(await preflight(env({ DATABASE_URL: workerUrl }), jwks))).toEqual(["login worker_login pertence a green_api"]);

    const admin = await t.admin();
    expect((await admin.post("/api/passwords", { title: "Portal", password: "segredo-sintetico", visibility_scope: "team" })).status).toBe(200);
    expect(failed(await preflight(env({ VAULT_KEYS: `2:${VAULT_KEY_2}` }), jwks))).toEqual(["cofre legível (1 senha(s))"]);

    const empty = (async () => new Response(JSON.stringify({ keys: [] }))) as typeof fetch;
    expect(failed(await preflight(env(), empty))).toEqual(["chaves públicas do Supabase Auth (JWKS)"]);
  });

  it("configuração inválida para antes de conectar e não mostra valores", async () => {
    const checks = await preflight(env({ AUTH_MODE: "local", LOCAL_AUTH_SECRET: "valor-que-nao-pode-aparecer" }), jwks);
    expect(failed(checks)).toEqual(["variáveis de ambiente"]);
    expect(JSON.stringify(checks)).not.toContain("valor-que-nao-pode-aparecer");
  });

  it("banco remoto sem TLS é falha", async () => {
    const checks = await preflight(env({ DATABASE_URL: "postgres://x:y@db.exemplo.invalid:5432/postgres" }), jwks);
    expect(failed(checks)).toContain("conexão com o banco cifrada");
    expect(failed(checks)).toContain("banco da API");
    expect(JSON.stringify(checks)).not.toContain("x:y@");
  });

  it("funciona com o login em somente leitura neste banco: não grava nada", async () => {
    await t.owner.query(`alter role api_login in database ${t.name} set default_transaction_read_only = on`);
    try {
      // A trava precisa valer de verdade: uma conexão nova deste login não consegue gravar.
      const probe = createDatabase({ connectionString: apiUrl, max: 1 });
      await expect(probe.query("update green.settings set updated_at=now()")).rejects.toMatchObject({ code: "25006" });
      await probe.close();
      const checks = await preflight(env({ VAULT_KEYS: `1:${VAULT_KEY_1}` }), jwks);
      expect(failed(checks)).toEqual([]);
    } finally {
      await t.owner.query(`alter role api_login in database ${t.name} reset default_transaction_read_only`);
    }
  });
});
