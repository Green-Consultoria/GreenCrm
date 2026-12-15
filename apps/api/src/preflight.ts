/**
 * Conferência antes de publicar: ambiente, login do banco, isolamento e cofre.
 * Só lê. Nenhuma mensagem traz senha, chave, token ou URL de conexão.
 */
import { consistency, createDatabase, createVaultCipher, listMigrations, pendingMigrations, type Database } from "@green/db";
import { loadConfig, type Config } from "./config";

export interface Check {
  level: "ok" | "aviso" | "falha";
  name: string;
  detail?: string;
}

type Report = (passed: boolean, name: string, detail: string, level?: "aviso" | "falha") => void;
type Env = Record<string, string | undefined>;

const LOOPBACK = /@(127\.0\.0\.1|localhost|\[::1\])[:/]/;
const reason = (error: unknown) => (error as { code?: string }).code ?? (error as Error).message;

async function checkLogin(db: Database, role: "green_api" | "green_worker", report: Report) {
  const row = (await db.one(
    `select r.rolname as login, r.rolsuper, r.rolbypassrls,
            exists (select 1 from pg_namespace n where n.nspname = 'green' and pg_has_role(current_user, n.nspowner, 'member')) as owner,
            exists (select 1 from pg_roles g where g.rolname = $1 and pg_has_role(current_user, g.oid, 'member')) as member
       from pg_roles r where r.rolname = current_user`,
    [role],
  ))!;
  const restricted = !row.rolsuper && !row.rolbypassrls && !row.owner;
  report(restricted, `login ${row.login} é restrito`, "não use o dono do banco, superusuário ou BYPASSRLS nos serviços");
  report(row.member, `login ${row.login} pertence a ${role}`, `crie o login com "in role ${role}"`);
  if (restricted && row.member) await checkMinimumAccess(db, row.login, role, report);
  return restricted && row.member;
}

/** G41: revalida, no banco de verdade, o que o ambiente de teste já prova: acesso mínimo e auditoria só de acréscimo. */
async function checkMinimumAccess(db: Database, login: string, role: "green_api" | "green_worker", report: Report) {
  const create = (await db.one(
    `select has_schema_privilege(current_user, 'green', 'CREATE') as green, has_schema_privilege(current_user, 'public', 'CREATE') as pub,
            has_database_privilege(current_user, current_database(), 'CREATE') as db`,
  ))!;
  report(!create.green, `login ${login} não cria objetos no schema green`, "retire o CREATE do schema green");
  report(!create.pub && !create.db, `login ${login} não cria objetos no banco`, "retire o CREATE do schema public e do banco do login", "aviso");

  const excess = await db.query(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'green' and c.relkind in ('r', 'p')
        and (has_table_privilege(current_user, c.oid, 'TRUNCATE') or has_table_privilege(current_user, c.oid, 'REFERENCES') or has_table_privilege(current_user, c.oid, 'TRIGGER'))
      order by 1`,
  );
  report(!excess.length, `login ${login} sem TRUNCATE, REFERENCES nem TRIGGER`, excess.map((r) => r.relname).join(", "));

  const audit = (await db.one(
    `select has_table_privilege(current_user, 'green.audit_logs', 'UPDATE') as changes, has_table_privilege(current_user, 'green.audit_logs', 'DELETE') as erases`,
  ))!;
  report(!audit.changes && !audit.erases, `login ${login} só acrescenta à auditoria`, "retire UPDATE e DELETE de green.audit_logs (migração 0021)");

  if (role === "green_worker") {
    const reads = await db.query(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'green' and c.relname in ('sales', 'password_vault', 'password_vault_access', 'local_credentials', 'commission_installments', 'quotes')
          and has_table_privilege(current_user, c.oid, 'SELECT') order by 1`,
    );
    report(!reads.length, "login do worker não lê venda, comissão, cofre nem credenciais", reads.map((r) => r.relname).join(", "));
  }
}

async function checkDatabase(db: Database, config: Config, report: Report) {
  if (!(await checkLogin(db, "green_api", report))) return;
  const session = (await db.one("select current_setting('search_path') as path, current_setting('TimeZone') as zone"))!;
  report(/(^|,)\s*"?green"?(,|$)/.test(session.path), "search_path inclui green", "o pooler ignorou a opção; use conexão direta ou pooler em modo sessão");
  report(session.zone === config.APP_TIMEZONE, `fuso da sessão é ${config.APP_TIMEZONE}`, `veio ${session.zone}; use conexão direta ou pooler em modo sessão`);

  const pending = await pendingMigrations(db, await listMigrations());
  report(!pending.length, "migrações aplicadas", `${pending.length} pendente(s): rode pnpm db:migrate`);
  if (pending.length) return;

  const open = await db.query("select tablename from pg_tables where schemaname = 'green' and not rowsecurity order by 1");
  report(!open.length, "RLS ligada em todas as tabelas", open.map((r) => r.tablename).join(", "));
  const exposed = await db.query("select rolname from pg_roles where rolname in ('anon','authenticated') and has_schema_privilege(oid, 'green', 'usage')");
  report(!exposed.length, "anon e authenticated sem acesso ao schema green", exposed.map((r) => r.rolname).join(", "));

  const column = config.AUTH_MODE === "supabase" ? "and auth_user_id is not null" : "";
  const admin = await db.one(`select 1 from green.profiles where is_admin and status = 'active' and not deleted ${column} limit 1`);
  report(!!admin, "há um administrador que consegue entrar", "crie o primeiro com pnpm admin:create --admin --auth-user-id …");

  const cipher = createVaultCipher(config.VAULT_KEYS);
  const secrets = await db.query("select id, encrypted_password from green.password_vault where not deleted and coalesce(encrypted_password, '') <> ''");
  const unreadable = secrets.filter((s) => !cipher || cipher.decrypt(s.encrypted_password, s.id) === null).length;
  report(!unreadable, `cofre legível (${secrets.length} senha(s))`, `${unreadable} sem chave em VAULT_KEYS`);

  // Quem veio do sistema antigo entra com alcance geral: liberar dados reais sem rever isso expõe todas as carteiras.
  const inherited = (await db.one(
    `select count(*)::int as total from green.profiles p left join green.access_roles r on r.id = p.role_id and not r.deleted
      where p.status = 'active' and not p.deleted and not p.is_admin and p.user_type = 'staff'
        and ((p.scopes <> '{}' and p.scopes_inherited) or (p.scopes = '{}' and coalesce(r.scopes_inherited, false)))`,
  ))!.total as number;
  report(!inherited, "alcance por carteira revisado", `${inherited} pessoa(s) com alcance geral herdado; revise em Usuários e acessos antes de liberar`, "aviso");

  const found = await consistency(db);
  if (!found.length) report(true, "dados consistentes", "");
  for (const item of found) report(false, item.name, `${item.count} caso(s), ids ${item.ids.join(", ")}${item.count > item.ids.length ? "…" : ""}`, "aviso");
}

export async function preflight(env: Env, fetcher: typeof fetch = fetch): Promise<Check[]> {
  const checks: Check[] = [];
  const report: Report = (passed, name, detail, level = "falha") => checks.push(passed ? { level: "ok", name } : { level, name, detail });

  let config: Config;
  try {
    config = loadConfig(env);
  } catch (error) {
    report(false, "variáveis de ambiente", (error as Error).message);
    return checks;
  }
  report(true, "variáveis de ambiente", "");
  report(config.NODE_ENV === "production", "NODE_ENV=production", `está ${config.NODE_ENV}`, "aviso");
  report(config.DATABASE_SSL === "true" || LOOPBACK.test(config.DATABASE_URL), "conexão com o banco cifrada", "defina DATABASE_SSL=true");
  report(!!config.VAULT_KEYS, "VAULT_KEYS definida", "o cofre não grava nem revela senhas", "aviso");
  const meta = ["META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "META_PAGE_ID", "META_PAGE_ACCESS_TOKEN"] as const;
  const absent = meta.filter((name) => !config[name]);
  report(!absent.length, "integração Meta configurada", `ausentes: ${absent.join(", ")}`, "aviso");

  const connect = (url: string) => createDatabase({ connectionString: url, ssl: config.DATABASE_SSL === "true", timeZone: config.APP_TIMEZONE, max: 1 });
  const db = connect(config.DATABASE_URL);
  try {
    await checkDatabase(db, config, report);
  } catch (error) {
    report(false, "banco da API", reason(error));
  } finally {
    await db.close();
  }

  if (env.WORKER_DATABASE_URL) {
    const worker = connect(env.WORKER_DATABASE_URL);
    try {
      await checkLogin(worker, "green_worker", report);
    } catch (error) {
      report(false, "banco do worker", reason(error));
    } finally {
      await worker.close();
    }
  }

  if (config.AUTH_MODE === "supabase" && !config.SUPABASE_JWT_SECRET) {
    const name = "chaves públicas do Supabase Auth (JWKS)";
    try {
      const response = await fetcher(`${config.SUPABASE_URL!.replace(/\/$/, "")}/auth/v1/.well-known/jwks.json`, { signal: AbortSignal.timeout(10_000) });
      const body = (response.ok ? await response.json() : {}) as { keys?: unknown[] };
      report(!!body.keys?.length, name, "sem chaves: confira SUPABASE_URL; em projeto que assina com HS256, defina SUPABASE_JWT_SECRET");
    } catch {
      report(false, name, "sem resposta de SUPABASE_URL");
    }
  }
  return checks;
}
