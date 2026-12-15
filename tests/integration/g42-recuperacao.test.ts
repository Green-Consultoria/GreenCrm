/**
 * G42 · backup, restauração e rotação de chave, em base sintética e banco descartável. Nada aqui toca a base de quem roda
 * os testes: a base de origem é um clone do modelo e cada restauração vai para um banco novo, migrado e vazio.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, migrate } from "@green/db";
import { buildApp } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { preflight } from "../../apps/api/src/preflight";
import { createTestApp, PASSWORD, VAULT_KEY_1, VAULT_KEY_2, type Session, type TestApp } from "../support/app";
import { PESSOAS, seedScenario, type Scenario } from "../support/cenario";
import { dumpLogical, fingerprint, restoreLogical } from "../support/recuperacao";

const LOCAL_SECRET = "segredo-local-somente-para-testes-0123456789";
const SEGREDOS: Record<string, string> = { "Portal A": "senha-portal-a-123", "Portal B": "senha-portal-b-456", "Portal C (excluído)": "senha-portal-c-789" };
const run = promisify(execFile);

let t: TestApp;
let s: Scenario;
let admin: Session;
let workdir: string;
let source: Awaited<ReturnType<typeof fingerprint>>;
const vaultId: Record<string, number> = {};
const created: { name: string; owner: ReturnType<typeof createDatabase>; api: ReturnType<typeof createDatabase> }[] = [];
const apps: Awaited<ReturnType<typeof buildApp>>[] = [];

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  admin = await t.signIn("admin@example.test", s.id.admin);
  for (const [title, password] of Object.entries(SEGREDOS)) {
    const res = await admin.post("/api/passwords", { title, password, visibility_scope: title === "Portal B" ? "shared" : "private" });
    expect(res.status, title).toBe(200);
    vaultId[title] = res.body.id;
  }
  expect((await admin.del(`/api/passwords/${vaultId["Portal C (excluído)"]}`)).status).toBe(200);
  // Comissões, para a base ter dinheiro e histórico de verdade.
  const parcela = { expected_amount: "913.57", due_month: 1, due_year: 2030 };
  expect((await admin.post("/api/commissions/generate", { sale_id: s.sale.direct, schedule: [parcela, parcela, parcela] })).status).toBe(200);
  workdir = await mkdtemp(join(tmpdir(), "green-recuperacao-"));
  source = await fingerprint(t.owner);
});
afterAll(async () => {
  for (const app of apps) await app.close();
  for (const db of created) await Promise.all([db.owner.close(), db.api.close()]);
  const admin = new pg.Client({ connectionString: `postgres://postgres:postgres@127.0.0.1:${inject("pgPort")}/postgres` });
  await admin.connect();
  for (const db of created) await admin.query(`drop database if exists ${db.name} with (force)`);
  await admin.end();
  await rm(workdir, { recursive: true, force: true });
  await t.close();
});

const url = (database: string, user = "postgres", password = "postgres") => `postgres://${user}:${password}@127.0.0.1:${inject("pgPort")}/${database}`;

/** Banco novo, só com as migrações aplicadas: o que um projeto limpo tem antes de restaurar. */
async function emptyDatabase() {
  const name = `r_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: url("postgres") });
  await client.connect();
  await client.query(`create database ${name}`);
  await client.end();
  await migrate(url(name));
  const db = { name, owner: createDatabase({ connectionString: url(name), max: 2 }), api: createDatabase({ connectionString: url(name, "api_login", "api"), max: 4 }) };
  created.push(db);
  return db;
}

async function backup() {
  const dir = await mkdtemp(join(workdir, "backup-"));
  return { dir, manifest: await dumpLogical(t.owner, dir) };
}

async function restored() {
  const { dir } = await backup();
  const target = await emptyDatabase();
  await restoreLogical(target.owner, dir);
  return target;
}

/** A API sobre uma base restaurada, com as chaves do cofre que o teste escolher. */
async function appOn(target: Awaited<ReturnType<typeof emptyDatabase>>, vaultKeys?: string) {
  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: url(target.name), AUTH_MODE: "local", LOCAL_AUTH_SECRET: LOCAL_SECRET, ...(vaultKeys ? { VAULT_KEYS: vaultKeys } : {}) });
  const app = await buildApp({ db: target.api, config });
  apps.push(app);
  const as = async (email: string) => {
    const login = await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email, password: PASSWORD } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    return {
      get: async (path: string) => { const r = await app.inject({ method: "GET", url: path, headers }); return { status: r.statusCode, body: r.json() }; },
      post: async (path: string, payload: object = {}) => { const r = await app.inject({ method: "POST", url: path, headers, payload }); return { status: r.statusCode, body: r.json() }; },
    };
  };
  return { app, as };
}

const check = (target: Awaited<ReturnType<typeof emptyDatabase>>, extra: Record<string, string> = {}) =>
  preflight(
    {
      NODE_ENV: "production", DATABASE_URL: url(target.name, "api_login", "api"), AUTH_MODE: "supabase", SUPABASE_URL: "https://projeto.supabase.test", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste",
      VAULT_KEYS: `1:${VAULT_KEY_1}`, META_APP_SECRET: "s", META_WEBHOOK_VERIFY_TOKEN: "v", META_PAGE_ID: "1", META_PAGE_ACCESS_TOKEN: "p", ...extra,
    },
    (async () => new Response(JSON.stringify({ keys: [{ kty: "EC" }] }))) as typeof fetch,
  );

describe("G42 · backup e restauração", () => {
  it("as 42 tabelas voltam iguais (linhas e conteúdo), a origem não muda e as sequências seguem depois do maior ID", async () => {
    const { dir, manifest } = await backup();
    expect(Object.keys(manifest.tables)).toHaveLength(42);
    expect(manifest.tables.leads!.rows).toBeGreaterThanOrEqual(6);
    expect(manifest.tables.password_vault!.rows).toBe(3);
    expect(manifest.migrations.length).toBeGreaterThanOrEqual(21);

    const target = await emptyDatabase();
    expect(await restoreLogical(target.owner, dir)).toEqual({ tables: 42, rows: Object.values(manifest.tables).reduce((sum, entry) => sum + entry.rows, 0) });
    expect(await fingerprint(target.owner)).toEqual(source);
    expect(await fingerprint(t.owner)).toEqual(source);

    const maxSource = (await t.owner.one("select max(id)::int as id from green.leads"))!.id as number;
    const next = await target.owner.insert("sources", { title: "Origem criada depois da restauração" });
    expect(next).toBeGreaterThan((await t.owner.one("select max(id)::int as id from green.sources"))!.id as number);
    expect(await target.owner.one("select count(*)::int as n from green.leads where id > $1", [maxSource])).toEqual({ n: 0 });
  });

  it("valor monetário, data com fuso e campo estruturado voltam sem perda", async () => {
    const target = await restored();
    const query = "select id, expected_amount::text as a, due_date::text as d, version, created_at::text as c from green.commission_installments order by id";
    expect(await target.owner.query(query)).toEqual(await t.owner.query(query));
    const profiles = "select id, permissions::text as p, scopes::text as s from green.profiles order by id";
    expect(await target.owner.query(profiles)).toEqual(await t.owner.query(profiles));
    expect((await target.owner.one("select expected_amount::text as a from green.commission_installments order by id limit 1"))!.a).toBe("913.57");
  });

  it("a base restaurada atende as mesmas pessoas com as mesmas respostas e o mesmo isolamento", async () => {
    const target = await restored();
    const { as } = await appOn(target, `1:${VAULT_KEY_1}`);
    const people = Object.fromEntries(PESSOAS.filter((p) => p.status !== "inactive" && ["admin", "ana", "caio", "lia", "bia"].includes(p.key)).map((p) => [p.key, p.email]));
    for (const [key, email] of Object.entries(people)) {
      const original = await t.signIn(email, s.id[key]);
      const copy = await as(email);
      for (const path of ["/api/leads", "/api/sales", "/api/commissions/summary", "/api/dashboard"]) {
        const [a, b] = [await original.get(path), await copy.get(path)];
        expect([key, path, b.status]).toEqual([key, path, a.status]);
        // O painel traz a hora em que foi montado, que muda entre uma chamada e outra; nenhum registro é tocado por isso.
        const same = (body: any) => JSON.stringify(path === "/api/dashboard" ? { ...body, updated_at: undefined } : body);
        expect(same(b.body), `${key} ${path}`).toBe(same(a.body));
      }
    }
    // O isolamento entre consultores continua: Caio não lê a oportunidade da Ana na base restaurada.
    expect((await (await as("caio@example.test")).get(`/api/leads/${s.lead.souza}`)).status).toBe(404);
    expect((await (await as("ana@example.test")).get(`/api/leads/${s.lead.souza}`)).status).toBe(200);
    // E a senha de entrada sobrevive: o hash foi restaurado, não recriado.
    expect((await app_login(target, "ana@example.test", "outra-senha")).statusCode).toBe(401);
  });

  it("as permissões do banco continuam as das migrações na base restaurada: auditoria só de acréscimo e o worker sem venda", async () => {
    const target = await restored();
    await expect(target.api.exec("update green.audit_logs set action = 'x'")).rejects.toMatchObject({ code: "42501" });
    await expect(target.api.exec("delete from green.audit_logs")).rejects.toMatchObject({ code: "42501" });
    const worker = createDatabase({ connectionString: url(target.name, "worker_login", "worker"), max: 1 });
    await expect(worker.query("select 1 from green.sales limit 1")).rejects.toMatchObject({ code: "42501" });
    await worker.close();
    const checks = await check(target);
    expect(checks.filter((c) => c.level === "falha").map((c) => c.name)).toEqual(["há um administrador que consegue entrar"]);
    expect((await check(target, { DATABASE_URL: url(target.name) })).filter((c) => c.level === "falha").map((c) => c.name)).toEqual(["login postgres é restrito"]);
  });

  it("recusa backup adulterado ou incompleto, banco de outra versão e banco que já tem dado", async () => {
    const { dir } = await backup();

    const tampered = await emptyDatabase();
    const file = join(dir, "clients.ndjson");
    const original = await readFile(file, "utf8");
    await writeFile(file, original.replace("Souza", "Souzo"));
    await expect(restoreLogical(tampered.owner, dir)).rejects.toThrow("clients.ndjson não confere com o manifesto");
    expect(await tampered.owner.one("select 1 from green.clients limit 1")).toBeNull();
    await writeFile(file, original);

    await rm(join(dir, "leads.ndjson"));
    await expect(restoreLogical(tampered.owner, dir)).rejects.toThrow("leads.ndjson ausente");
    await writeFile(join(dir, "leads.ndjson"), (await t.owner.query("select to_jsonb(t)::text as j from green.leads t order by to_jsonb(t)::text")).map((r) => r.j).join("\n") + "\n");

    const outdated = await emptyDatabase();
    await outdated.owner.exec("delete from green_migrations.applied where name = (select max(name) from green_migrations.applied)");
    await expect(restoreLogical(outdated.owner, dir)).rejects.toThrow("mesma versão de migração");

    const used = await emptyDatabase();
    await used.owner.insert("sources", { title: "Já existia" });
    await expect(restoreLogical(used.owner, dir)).rejects.toThrow("não está vazio (sources)");
    expect(await used.owner.one("select count(*)::int as n from green.clients")).toEqual({ n: 0 });

    // O que deu certo antes continua certo: o backup original, intacto, restaura.
    const fine = await emptyDatabase();
    await expect(restoreLogical(fine.owner, dir)).resolves.toMatchObject({ tables: 42 });
  });
});

async function app_login(target: Awaited<ReturnType<typeof emptyDatabase>>, email: string, password: string) {
  const { app } = await appOn(target);
  return app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email, password } });
}

describe("G42 · registros cifrados e rotação de chave", () => {
  it("com a chave certa o cofre restaurado revela cada senha; com outra chave, sem chave ou com o valor num ID errado, não", async () => {
    const target = await restored();
    const right = await (await appOn(target, `1:${VAULT_KEY_1}`)).as("admin@example.test");
    for (const [title, password] of Object.entries(SEGREDOS).filter(([title]) => !title.includes("excluído"))) {
      const res = await right.post(`/api/passwords/${vaultId[title]}/reveal`);
      expect([title, res.status, res.body.password ?? res.body.value ?? res.body.secret]).toEqual([title, 200, password]);
    }
    expect((await check(target)).find((c) => c.name.startsWith("cofre legível"))).toMatchObject({ level: "ok", name: "cofre legível (2 senha(s))" });

    // Outra chave com o mesmo número de versão, e nenhuma chave: o valor não abre e nada vaza.
    for (const keys of [`1:${VAULT_KEY_2}`, undefined]) {
      const wrong = await (await appOn(target, keys)).as("admin@example.test");
      const res = await wrong.post(`/api/passwords/${vaultId["Portal A"]}/reveal`);
      expect([keys, res.status, res.body.message]).toEqual([keys, 422, "Não foi possível descriptografar a senha."]);
      expect(JSON.stringify(res.body)).not.toContain("senha-portal-a-123");
    }
    const noKey = await check(target, { VAULT_KEYS: `1:${VAULT_KEY_2}` });
    expect(noKey.find((c) => c.name.startsWith("cofre legível"))).toMatchObject({ level: "falha", detail: "2 sem chave em VAULT_KEYS" });

    // O valor cifrado de um registro colado em outro ID não abre: a cifra amarra o valor ao ID, por isso a restauração preserva os IDs.
    await target.owner.exec(
      "update green.password_vault set encrypted_password = (select encrypted_password from green.password_vault where id = $1) where id = $2",
      [vaultId["Portal A"], vaultId["Portal B"]],
    );
    expect((await right.post(`/api/passwords/${vaultId["Portal B"]}/reveal`)).status).toBe(422);
    expect((await right.post(`/api/passwords/${vaultId["Portal A"]}/reveal`)).status).toBe(200);
  });

  const rotate = (target: Awaited<ReturnType<typeof emptyDatabase>>, keys: string) =>
    run(process.execPath, ["--import", "tsx", "packages/db/src/cli/rotate-vault.ts"], {
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(path|systemroot|windir|temp|tmp|home|userprofile|comspec|pathext)$/i.test(k))), MIGRATION_DATABASE_URL: url(target.name), VAULT_KEYS: keys } as NodeJS.ProcessEnv,
      encoding: "utf8",
    }).then(
      ({ stdout }) => ({ code: 0, out: stdout }),
      (error) => ({ code: error.code as number, out: String(error.stdout ?? "") + String(error.stderr ?? "") }),
    );

  it("rotação na cópia: recifra tudo para a versão nova, repetir não muda nada, a chave nova sozinha basta e a antiga sozinha não", async () => {
    const target = await restored();
    const keys = `1:${VAULT_KEY_1},2:${VAULT_KEY_2}`;
    const first = await rotate(target, keys);
    expect([first.code, first.out.trim()]).toEqual([0, "Cofre: 3 com senha; 3 recifradas para a versão 2; 0 já atuais; 0 sem chave."]);
    const stored = await target.owner.query("select id, encrypted_password from green.password_vault order by id");
    expect(stored.every((row) => String(row.encrypted_password).startsWith("gv1:2:"))).toBe(true);
    const snapshot = await fingerprint(target.owner);

    const again = await rotate(target, keys);
    expect([again.code, again.out.trim()]).toEqual([0, "Cofre: 3 com senha; 0 recifradas para a versão 2; 3 já atuais; 0 sem chave."]);
    expect(await fingerprint(target.owner)).toEqual(snapshot);

    const onlyNew = await (await appOn(target, `2:${VAULT_KEY_2}`)).as("admin@example.test");
    expect((await onlyNew.post(`/api/passwords/${vaultId["Portal A"]}/reveal`)).status).toBe(200);
    const onlyOld = await (await appOn(target, `1:${VAULT_KEY_1}`)).as("admin@example.test");
    expect((await onlyOld.post(`/api/passwords/${vaultId["Portal A"]}/reveal`)).status).toBe(422);
    // Depois da rotação a chave antiga já pode sair do ambiente: o preflight confirma com só a nova.
    expect((await check(target, { VAULT_KEYS: `2:${VAULT_KEY_2}` })).find((c) => c.name.startsWith("cofre legível"))?.level).toBe("ok");

    // A origem não foi tocada: continua legível só com a chave antiga.
    expect(await fingerprint(t.owner)).toEqual(source);
    const original = await t.signIn("admin@example.test", s.id.admin);
    expect((await original.post(`/api/passwords/${vaultId["Portal A"]}/reveal`)).status).toBe(200);
  });

  it("rotação sem a chave antiga para e não altera nada: o valor cifrado é preservado e o comando sai com erro", async () => {
    const target = await restored();
    const before = await fingerprint(target.owner);
    const result = await rotate(target, `2:${VAULT_KEY_2}`);
    expect([result.code, result.out.trim()]).toEqual([2, "Cofre: 3 com senha; 0 recifradas para a versão 2; 0 já atuais; 3 sem chave."]);
    expect(await fingerprint(target.owner)).toEqual(before);
    const withOld = await (await appOn(target, `1:${VAULT_KEY_1}`)).as("admin@example.test");
    expect((await withOld.post(`/api/passwords/${vaultId["Portal A"]}/reveal`)).status).toBe(200);
  });
});
