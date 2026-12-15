/**
 * G41 · acesso mínimo no banco. Lê o catálogo do PostgreSQL e confere, por papel, o que cada processo pode: a API e o
 * worker não são superusuário nem criam objeto, o worker enxerga só as tabelas da fila de leads, nenhum dos dois reescreve
 * a auditoria, toda tabela tem RLS e as funções não elevam privilégio. Depois repete o essencial como as credenciais
 * reais (`api_login` e `worker_login`), que é o que a produção usa, para provar o comportamento e não só a configuração.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { preflight, type Check } from "../../apps/api/src/preflight";
import { createTestApp, VAULT_KEY_1, type TestApp } from "../support/app";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

type Privileges = Record<string, string>;
const KINDS: Record<string, string> = { S: "SELECT", I: "INSERT", U: "UPDATE", D: "DELETE", T: "TRUNCATE", R: "REFERENCES", G: "TRIGGER" };

/** Privilégios de tabela do papel, no formato "SIUD" por tabela, lidos do catálogo. */
async function privilegesOf(role: string): Promise<Privileges> {
  const rows = await t.owner.query<{ relname: string; p: string }>(
    `select c.relname,
            ${Object.entries(KINDS).map(([k, kind]) => `case when has_table_privilege($1, c.oid, '${kind}') then '${k}' else '' end`).join(" || ")} as p
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'green' and c.relkind in ('r', 'p')
      order by 1`,
    [role],
  );
  return Object.fromEntries(rows.map((row) => [row.relname, row.p]));
}
const sorted = (value: string) => [...value].sort().join("");

/** Tudo o que o worker lê ou grava para receber, deduplicar e registrar leads da Meta. */
const WORKER: Privileges = {
  audit_logs: "IS",
  client_contacts: "ISU",
  clients: "ISU",
  duplicate_reviews: "IS",
  interactions: "ISU",
  lead_statuses: "S",
  leads: "ISU",
  meta_raw_leads: "ISU",
  meta_sync_runs: "ISU",
  meta_webhook_events: "ISU",
  operators: "S",
  profiles: "S",
  settings: "S",
  sources: "IS",
  worker_heartbeats: "ISU",
};
/** A API faz tudo nas tabelas, com duas exceções que a própria regra de negócio pede. */
const API_EXCEPTIONS: Privileges = {
  // Nenhuma linha de auditoria é corrigida ou apagada pelo sistema.
  audit_logs: "IS",
  // A operação financeira é registro de fato: nasce, avança de estado e nunca some.
  financial_operations: "ISU",
};

describe("G41 · papéis do banco", () => {
  it("API e worker não têm atributos de administrador, e os logins só herdam o papel do próprio processo", async () => {
    const roles = await t.owner.query<{ rolname: string; rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean; rolbypassrls: boolean; rolreplication: boolean; rolcanlogin: boolean }>(
      "select rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication, rolcanlogin from pg_roles where rolname in ('green_api', 'green_worker', 'api_login', 'worker_login') order by 1",
    );
    expect(roles.map((r) => r.rolname)).toEqual(["api_login", "green_api", "green_worker", "worker_login"]);
    for (const role of roles) {
      expect(role, role.rolname).toMatchObject({ rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false, rolreplication: false });
    }
    // Os papéis de função não entram sozinhos: só quem recebe um login real.
    expect(roles.filter((r) => r.rolname.startsWith("green_")).every((r) => !r.rolcanlogin)).toBe(true);

    const memberships = await t.owner.query<{ member: string; role: string }>(
      "select m.rolname as member, r.rolname as role from pg_auth_members a join pg_roles m on m.oid = a.member join pg_roles r on r.oid = a.roleid where m.rolname in ('api_login', 'worker_login') order by 1, 2",
    );
    expect(memberships).toEqual([
      { member: "api_login", role: "green_api" },
      { member: "worker_login", role: "green_worker" },
    ]);
  });

  it("nenhum dos dois cria objeto no banco, no esquema do produto ou no esquema público", async () => {
    const row = await t.owner.one(
      `select has_schema_privilege('green_api', 'green', 'CREATE') as api_green, has_schema_privilege('green_worker', 'green', 'CREATE') as worker_green,
              has_schema_privilege('green_api', 'public', 'CREATE') as api_public, has_schema_privilege('green_worker', 'public', 'CREATE') as worker_public,
              has_database_privilege('api_login', current_database(), 'CREATE') as api_db, has_database_privilege('worker_login', current_database(), 'CREATE') as worker_db`,
    );
    expect(row).toEqual({ api_green: false, worker_green: false, api_public: false, worker_public: false, api_db: false, worker_db: false });
  });

  it("toda tabela do produto tem RLS ligada e só os papéis da API e do worker têm política", async () => {
    const tables = await t.owner.query<{ relname: string; relrowsecurity: boolean }>(
      "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'green' and c.relkind in ('r', 'p') order by 1",
    );
    expect(tables.length).toBeGreaterThanOrEqual(42);
    expect(tables.filter((table) => !table.relrowsecurity).map((table) => table.relname)).toEqual([]);

    const policies = await t.owner.query<{ tablename: string; roles: string }>("select tablename, roles::text as roles from pg_policies where schemaname = 'green'");
    // Nenhuma política vale para PUBLIC, anon ou authenticated: o navegador não chega às tabelas internas.
    expect(policies.every((policy) => policy.roles === "{green_api}" || policy.roles === "{green_worker}")).toBe(true);
    // Toda tabela tem política da API, e as do worker são exatamente as tabelas liberadas a ele.
    const api = new Set(policies.filter((p) => p.roles === "{green_api}").map((p) => p.tablename));
    expect(tables.filter((table) => !api.has(table.relname)).map((table) => table.relname)).toEqual([]);
    expect(policies.filter((p) => p.roles === "{green_worker}").map((p) => p.tablename).sort()).toEqual(Object.keys(WORKER).sort());
  });

  it("o worker recebe exatamente as tabelas da fila de leads, cada uma com o mínimo", async () => {
    const worker = await privilegesOf("green_worker");
    const granted = Object.fromEntries(Object.entries(worker).filter(([, p]) => p).map(([table, p]) => [table, sorted(p)]));
    expect(granted).toEqual(Object.fromEntries(Object.entries(WORKER).map(([table, p]) => [table, sorted(p)])));
    // Nunca apaga, esvazia, cria gatilho ou referência.
    for (const [table, p] of Object.entries(worker)) expect(p, table).not.toMatch(/[DTRG]/);
  });

  it("a API faz o trabalho do dia nas tabelas, sem apagar auditoria, sem esvaziar nada e sem apagar operação financeira", async () => {
    const api = await privilegesOf("green_api");
    for (const [table, p] of Object.entries(api)) {
      expect(sorted(p), table).toBe(sorted(API_EXCEPTIONS[table] ?? "SIUD"));
    }
  });

  it("as funções do produto não executam com privilégio de dono e só os papéis do produto as chamam", async () => {
    const functions = await t.owner.query<{ proname: string; prosecdef: boolean; acl: string | null }>(
      "select p.proname, p.prosecdef, p.proacl::text as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'green' order by 1",
    );
    expect(functions.length).toBeGreaterThanOrEqual(4);
    for (const fn of functions) {
      expect(fn.prosecdef, `${fn.proname} não pode ser SECURITY DEFINER`).toBe(false);
      // Uma lista de acesso presente e sem entrada vazia ("=X/...") significa que PUBLIC não executa.
      expect(fn.acl, fn.proname).not.toBeNull();
      expect(fn.acl, fn.proname).not.toMatch(/(^|[{,])=X\//);
    }
  });
});

describe("G41 · como as credenciais reais se comportam", () => {
  const denied = async (promise: Promise<unknown>) => {
    const error = await promise.then(() => null, (e) => e as { code?: string; message: string });
    expect(error, "devia ter sido negado").not.toBeNull();
    return error!;
  };

  it("a API não altera estrutura, não vira outro papel e não cria papel", async () => {
    for (const sql of [
      "create table green.zz_teste (id int)",
      "alter table green.leads add column zz_teste int",
      "drop table green.leads",
      "truncate green.leads",
      "create role zz_teste",
      "create schema zz_teste",
      "create function green.zz_teste() returns int language sql as 'select 1'",
    ]) {
      expect((await denied(t.apiDb.exec(sql))).code, sql).toBe("42501");
    }
    expect((await denied(t.apiDb.exec("set role postgres"))).code).toBe("42501");
    // A API continua trabalhando nas tabelas de que precisa.
    expect(await t.apiDb.exec("update green.settings set setting_value = setting_value where false")).toBe(0);
  });

  it("o worker não lê venda, cofre, credencial, comissão nem equipe e não escreve o que só a API escreve", async () => {
    for (const table of ["sales", "password_vault", "password_vault_access", "local_credentials", "commission_installments", "teams", "team_members", "financial_operations", "access_roles", "quotes"]) {
      expect((await denied(t.workerDb.query(`select 1 from green.${table} limit 1`))).code, `select ${table}`).toBe("42501");
    }
    expect((await denied(t.workerDb.exec("insert into green.tasks (lead_id) values (1)"))).code).toBe("42501");
    expect((await denied(t.workerDb.exec("delete from green.leads"))).code).toBe("42501");
    expect((await denied(t.workerDb.exec("truncate green.leads"))).code).toBe("42501");
    expect((await denied(t.workerDb.exec("create table green.zz_teste (id int)"))).code).toBe("42501");
    expect((await denied(t.workerDb.exec("set role postgres"))).code).toBe("42501");
  });

  it("a auditoria só recebe linhas novas: nem a API nem o worker alteram ou apagam o que já foi escrito", async () => {
    const insert = "insert into green.audit_logs (entity_type, entity_id, action) values ('probe', 1, 'g41_probe') returning id";
    const fromApi = await t.apiDb.one(insert);
    const fromWorker = await t.workerDb.one(insert);
    expect(fromApi?.id).toBeGreaterThan(0);
    expect(fromWorker?.id).toBeGreaterThan(0);

    for (const [name, db] of [["api", t.apiDb], ["worker", t.workerDb]] as const) {
      expect((await denied(db.exec("update green.audit_logs set action = 'adulterada' where action = 'g41_probe'"))).code, `${name} update`).toBe("42501");
      expect((await denied(db.exec("delete from green.audit_logs where action = 'g41_probe'"))).code, `${name} delete`).toBe("42501");
      expect((await denied(db.exec("truncate green.audit_logs"))).code, `${name} truncate`).toBe("42501");
    }
    // As duas linhas seguem lá, sem alteração.
    const rows = await t.owner.query("select action from green.audit_logs where action = 'g41_probe'");
    expect(rows).toHaveLength(2);
    await t.owner.exec("delete from green.audit_logs where action = 'g41_probe'");
  });
});

describe("G41 · a conferência de homologação revalida os papéis no banco de verdade", () => {
  const env = (extra: Record<string, string> = {}) => ({
    NODE_ENV: "production",
    DATABASE_URL: t.url.replace("postgres:postgres@", "api_login:api@"),
    WORKER_DATABASE_URL: t.url.replace("postgres:postgres@", "worker_login:worker@"),
    AUTH_MODE: "supabase",
    SUPABASE_URL: "https://projeto.supabase.test",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste",
    VAULT_KEYS: `1:${VAULT_KEY_1}`,
    META_APP_SECRET: "s", META_WEBHOOK_VERIFY_TOKEN: "v", META_PAGE_ID: "1", META_PAGE_ACCESS_TOKEN: "p",
    ...extra,
  });
  beforeAll(async () => {
    await t.owner.exec("insert into green.profiles (email, first_name, is_admin, auth_user_id) values ('admin-g41@example.test', 'A', true, gen_random_uuid())");
  });
  const jwks = (async () => new Response(JSON.stringify({ keys: [{ kty: "EC" }] }))) as typeof fetch;
  const failures = async () => (await preflight(env(), jwks)).filter((c: Check) => c.level === "falha").map((c) => c.name);

  it("com os papéis das migrações, as conferências de acesso mínimo passam para a API e para o worker", async () => {
    const checks = await preflight(env(), jwks);
    expect(checks.filter((c) => c.level === "falha")).toEqual([]);
    const names = checks.filter((c) => c.level === "ok").map((c) => c.name);
    for (const expected of [
      "login api_login não cria objetos no schema green",
      "login api_login sem TRUNCATE, REFERENCES nem TRIGGER",
      "login api_login só acrescenta à auditoria",
      "login worker_login só acrescenta à auditoria",
      "login do worker não lê venda, comissão, cofre nem credenciais",
    ]) expect(names).toContain(expected);
  });

  it("privilégio a mais é acusado: apagar auditoria, esvaziar tabela, criar objeto e ler venda no worker", async () => {
    await t.owner.exec("grant update, delete on green.audit_logs to green_api");
    await t.owner.exec("grant truncate on green.leads to green_api");
    await t.owner.exec("grant create on schema green to green_api");
    await t.owner.exec("grant select on green.sales to green_worker");
    try {
      expect(await failures()).toEqual([
        "login api_login não cria objetos no schema green",
        "login api_login sem TRUNCATE, REFERENCES nem TRIGGER",
        "login api_login só acrescenta à auditoria",
        "login do worker não lê venda, comissão, cofre nem credenciais",
      ]);
    } finally {
      await t.owner.exec("revoke update, delete on green.audit_logs from green_api");
      await t.owner.exec("revoke truncate on green.leads from green_api");
      await t.owner.exec("revoke create on schema green from green_api");
      await t.owner.exec("revoke select on green.sales from green_worker");
    }
    expect(await failures()).toEqual([]);
  });
});
