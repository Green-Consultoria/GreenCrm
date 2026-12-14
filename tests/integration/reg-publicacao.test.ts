/** Publicação: versão do banco no /health e conferência pré-deploy (A10 da auditoria). */
import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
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

describe("comando de recuperação do guia de publicação", () => {
  it("o SQL de docs/DEPLOY.md passa a senha privada adiante e registra", async () => {
    const guide = readFileSync("docs/DEPLOY.md", "utf8").replace(/\r\n/g, "\n");
    const block = guide.split("### Senha privada de responsável desativado")[1]!.split("```sql\n")[1]!.split("```")[0]!;
    const [list, move] = block.split(";").map((s) => s.trim()).filter(Boolean);
    const person = async (email: string, status: string) =>
      (await t.owner.one("insert into green.profiles (email, first_name, status) values ($1,'X',$2) returning id", [email, status]))!.id as number;
    const gone = await person("saiu@example.test", "inactive");
    const next = await person("fica@example.test", "active");
    const id = (await t.owner.one("insert into green.password_vault (title, owner_user_id, visibility_scope) values ('Privada',$1,'private') returning id", [gone]))!.id as number;

    expect(await t.owner.query(list!)).toEqual([{ id, title: "Privada", responsavel: "saiu@example.test" }]);
    await t.owner.query(move!.replace("<e-mail>", "fica@example.test").replace("<id>", String(id)));
    expect((await t.owner.one("select owner_user_id as v from green.password_vault where id=$1", [id]))!.v).toBe(next);
    expect((await t.owner.one("select action from green.audit_logs where entity_type='password_vault' and entity_id=$1", [id]))!.action).toBe("owner_reassigned_by_operator");
    await t.owner.query("delete from green.password_vault where id=$1", [id]);
  });
});

describe("peso e procedência", () => {
  it("listas grandes vão comprimidas e chegam iguais", async () => {
    const admin = await t.login({ email: "peso@example.test", isAdmin: true });
    for (let i = 0; i < 8; i++) await admin.post("/api/leads", { name: `Lead de Peso ${i}`, notes: "observação ".repeat(30) });
    const headers = { authorization: `Bearer ${admin.token}` };
    const plain = await t.app.inject({ url: "/api/leads", headers });
    const packed = await t.app.inject({ url: "/api/leads", headers: { ...headers, "accept-encoding": "gzip" } });
    expect(packed.headers["content-encoding"]).toBe("gzip");
    expect(packed.rawPayload.length).toBeLessThan(plain.rawPayload.length / 3);
    expect(gunzipSync(packed.rawPayload).toString()).toBe(plain.body);
  });

  it("pedido comprimido não é descompactado pelo servidor", async () => {
    const admin = await t.login({ email: "pedido@example.test", isAdmin: true });
    const response = await t.app.inject({
      method: "POST", url: "/api/leads", payload: gzipSync(JSON.stringify({ name: "Comprimido" })),
      headers: { authorization: `Bearer ${admin.token}`, "content-type": "application/json", "content-encoding": "gzip" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("o xlsx baixado do site do fabricante tem o hash conferido na instalação", () => {
    // pnpm add/update apagam esta linha: se o teste falhar, recoloque o integrity do pacote no lockfile.
    expect(readFileSync("pnpm-lock.yaml", "utf8")).toContain(
      "resolution: {integrity: sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==, tarball: https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz}",
    );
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

  it("avisa enquanto alguém segue com o alcance geral herdado da virada", async () => {
    const warned = async () => (await preflight(env(), jwks)).find((c) => c.name === "alcance por carteira revisado")!;
    expect((await warned()).level).toBe("ok");
    const id = (await t.owner.one(
      `insert into green.profiles (email, first_name, scopes, scopes_inherited) values ('herdado@example.test', 'Herdado', '{"carteira":"all"}', true) returning id`,
    ))!.id;
    expect(await warned()).toMatchObject({ level: "aviso", detail: expect.stringContaining("1 pessoa(s)") });
    await t.owner.query("update green.profiles set scopes_inherited = false where id = $1", [id]);
    expect((await warned()).level).toBe("ok");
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

  it("aponta o que a carga antiga pode trazer: parcela em dobro, venda cancelada em aberto e referência perdida", async () => {
    const client = (await t.owner.one("insert into green.clients (name) values ('Consistência') returning id"))!.id;
    const sale = async (status: string, operator: number | null) =>
      (await t.owner.one("insert into green.sales (client_id, sale_date, sale_value, status, operator_id) values ($1,current_date,100,$2,$3) returning id", [client, status, operator]))!.id as number;
    const part = (saleId: number, status: string, received: number) =>
      t.owner.query(
        "insert into green.commission_installments (sale_id, installment_no, commission_type, status, expected_amount, received_amount, due_month, due_year, due_date) values ($1,1,'comissao',$2,10,$3,1,2099,'2099-01-10')",
        [saleId, status, received],
      );
    const doubled = await sale("Vendida", null);
    await part(doubled, "Recebido", 10);
    await part(doubled, "Previsto", 0);
    const cancelled = await sale("Cancelada", null);
    await part(cancelled, "Previsto", 0);
    const orphan = await sale("Vendida", 999999);

    const warnings = (await preflight(env(), jwks)).filter((c) => c.level === "aviso").map((c) => [c.name, c.detail]);
    expect(warnings).toEqual([
      ["vendas com parcela repetida (o previsto conta em dobro)", `1 caso(s), ids ${doubled}`],
      ["vendas canceladas ou estornadas com parcela ainda a vencer", `1 caso(s), ids ${cancelled}`],
      ["sales.operator_id aponta para registro que não existe", `1 caso(s), ids ${orphan}`],
    ]);
    await t.owner.query("delete from green.commission_installments where sale_id = any($1::int[])", [[doubled, cancelled]]);
    await t.owner.query("delete from green.sales where client_id=$1", [client]);
    await t.owner.query("delete from green.clients where id=$1", [client]);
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
