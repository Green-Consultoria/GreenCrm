/**
 * G43 · migração que não quebra quem já está no ar. Banco descartável, dados sintéticos.
 *
 * O ponto de partida (BASE) é a última migração da versão publicada: o teste monta um banco nesse estado, grava dados
 * com SQL válido nessa versão do esquema (que nunca muda, porque migração aplicada é imutável) e aplica todas as
 * seguintes. Cada migração nova entra sozinha nessa prova, sem precisar mexer aqui. Ao publicar uma versão, suba BASE
 * para a última migração dela.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { findMigrationsDir, listMigrations, migrate, migrationGuard } from "@green/db";

const { checkMigrations, failures, executable } = migrationGuard;
const BASE = "0020_anuncios.sql";

const names: string[] = [];
let work: string;
let files: string[];

const url = (database: string) => `postgres://postgres:postgres@127.0.0.1:${inject("pgPort")}/${database}`;
async function sql<T extends object = Record<string, unknown>>(database: string, text: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: url(database) });
  await client.connect();
  try {
    return (await client.query(text, params)).rows as T[];
  } finally {
    await client.end();
  }
}
async function newDatabase() {
  const name = `m_${randomUUID().replaceAll("-", "")}`;
  await sql("postgres", `create database ${name}`);
  names.push(name);
  return name;
}
/** Uma pasta de migrações: as reais até `until` (inclusive), com a transformação opcional do texto. */
async function folder(options: { until?: string; transform?: (name: string, text: string) => string } = {}) {
  const dir = await mkdtemp(join(work, "migracoes-"));
  for (const file of files.filter((name) => !options.until || name <= options.until)) {
    const text = await readFile(join(findMigrationsDir(), file), "utf8");
    await writeFile(join(dir, file), options.transform ? options.transform(file, text) : text);
  }
  return dir;
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "green-migracao-"));
  files = await listMigrations();
});
afterAll(async () => {
  for (const name of names) await sql("postgres", `drop database if exists ${name} with (force)`);
  await rm(work, { recursive: true, force: true });
});

const sample = (name: string, text: string) => ({ name, sql: text });

describe("G43 · regras da guarda de migrações", () => {
  const published = [sample("0001_base.sql", "create table green.a (id int);"), sample("0002_mais.sql", "alter table green.a add column b text;")];

  it("versão igual à publicada e migração nova só aditiva passam", () => {
    expect(checkMigrations(published, published)).toEqual([]);
    const next = [...published, sample("0003_nova.sql", "create table green.c (id int);\nalter table green.a add column d text;\ncreate index a_b on green.a (b);")];
    expect(checkMigrations(published, next)).toEqual([]);
  });

  it("migração já publicada alterada, removida ou renomeada bloqueia", () => {
    const changed = [published[0]!, sample("0002_mais.sql", "alter table green.a add column b text not null default '';")];
    expect(failures(checkMigrations(published, changed)).map((p) => [p.rule, p.file])).toEqual([["imutavel", "0002_mais.sql"]]);
    expect(failures(checkMigrations(published, [published[0]!])).map((p) => [p.rule, p.file])).toEqual([["imutavel", "0002_mais.sql"]]);
    const renamed = [published[0]!, sample("0002_outro_nome.sql", published[1]!.sql)];
    expect(failures(checkMigrations(published, renamed)).map((p) => [p.rule, p.file])).toContainEqual(["imutavel", "0002_mais.sql"]);
  });

  it("a diferença de quebra de linha não conta como alteração", () => {
    const crlf = published.map((file) => sample(file.name, file.sql.replace(/\n/g, "\r\n")));
    expect(checkMigrations(published, crlf)).toEqual([]);
  });

  it("número repetido, buraco, nome fora do padrão e migração no meio da fila bloqueiam", () => {
    const rule = (head: ReturnType<typeof sample>[]) => failures(checkMigrations(published, head)).map((p) => p.rule);
    expect(rule([...published, sample("0002_duplicada.sql", "select 1;")])).toContain("sequencia");
    expect(rule([...published, sample("0004_pulou.sql", "select 1;")])).toContain("sequencia");
    expect(rule([...published, sample("0003_Maiuscula.sql", "select 1;")])).toContain("nome");
    expect(rule([...published, sample("nova.sql", "select 1;")])).toContain("nome");
    // Entrar antes da última publicada é "ordem" (com a publicada intacta, o número só pode estar repetido ou antes).
    const base = [...published, sample("0003_x.sql", "select 1;")];
    expect(failures(checkMigrations(base, [...base, sample("0002_b.sql", "select 1;")])).map((p) => p.rule)).toEqual(expect.arrayContaining(["ordem", "sequencia"]));
  });

  it.each([
    ["drop table green.a;", "apaga objeto"],
    ["alter table green.a drop column b;", "apaga objeto"],
    ["drop function green.f();", "apaga objeto"],
    ["truncate green.a;", "esvazia"],
    ["alter table green.a rename column b to c;", "renomeia"],
    ["alter table green.a alter column b type integer using b::int;", "muda o tipo"],
    ["alter table green.a alter column b set data type text;", "muda o tipo"],
    ["alter table green.a alter column b set not null;", "obrigatória"],
    ["delete from green.a;", "apaga todas"],
    ["do $$ begin drop table green.a; end $$;", "apaga objeto"],
  ])("mudança incompatível «%s» bloqueia, a menos que o arquivo a aprove com motivo", (statement, why) => {
    const bad = failures(checkMigrations(published, [...published, sample("0003_x.sql", `-- só um comentário\n${statement}`)]));
    expect(bad.map((p) => p.rule)).toEqual(["incompativel"]);
    expect(bad[0]!.message).toContain(why);
    const approved = checkMigrations(published, [...published, sample("0003_x.sql", `-- release: incompativel-aprovada: tabela sem uso desde a versão 12, confirmado\n${statement}`)]);
    expect(failures(approved)).toEqual([]);
    expect(approved[0]).toMatchObject({ level: "aviso", rule: "incompativel" });
    // Um motivo vazio ou curto não aprova.
    expect(failures(checkMigrations(published, [...published, sample("0003_x.sql", `-- release: incompativel-aprovada: ok\n${statement}`)]))).toHaveLength(1);
  });

  it("não confunde com o que não executa: comentário, texto, corpo de função e delete com where", () => {
    const harmless = [
      "-- drop table green.a;",
      "/* truncate green.a; */",
      "insert into green.a (b) values ('drop table x; truncate y');",
      "create function green.f() returns void language plpgsql as $body$ begin delete from green.a; drop table green.z; end $body$;",
      "delete from green.a where id = 1;",
      "alter table green.a add column drop_me text;",
      "drop index if exists green.a_b;",
      "drop policy if exists p on green.a;",
    ].join("\n");
    expect(checkMigrations(published, [...published, sample("0003_x.sql", harmless)])).toEqual([]);
    expect(executable("do $$ begin drop table green.a; end $$;")).toContain("drop table");
    expect(executable("create function f() returns int as $$ begin drop table x; end $$ language plpgsql;")).not.toContain("drop table");
  });

  it("transação própria e índice concorrente bloqueiam; privilégio retirado só avisa", () => {
    const rule = (text: string) => checkMigrations(published, [...published, sample("0003_x.sql", text)]).map((p) => [p.level, p.rule]);
    expect(rule("begin;\ncreate table green.c (id int);\ncommit;")).toEqual([["erro", "transacao"]]);
    expect(rule("create index concurrently i on green.a (b);")).toEqual([["erro", "transacao"]]);
    expect(rule("revoke update on green.a from green_api;")).toEqual([["aviso", "privilegio"]]);
  });

  it("as migrações reais cumprem as regras contra si mesmas e contra a versão sem a última", async () => {
    const head = await Promise.all(files.map(async (name) => sample(name, await readFile(join(findMigrationsDir(), name), "utf8"))));
    expect(checkMigrations(head, head)).toEqual([]);
    expect(failures(checkMigrations(head.slice(0, -1), head))).toEqual([]);
    expect(failures(checkMigrations([], head))).toEqual([]);
  });
});

describe("G43 · migração em banco de verdade", () => {
  it("falha no meio da migração nova: nada é aplicado pela metade, os dados ficam, a trava é solta e a mensagem não vaza a conexão", async () => {
    const db = await newDatabase();
    await migrate(url(db));
    await sql(db, "insert into green.sources (title) values ('Origem que tem de continuar')");
    const before = await sql(db, "select name, checksum from green_migrations.applied order by name");

    const broken = await folder();
    await writeFile(join(broken, "0999_quebra.sql"), "create table green.parcial (id int);\ninsert into green.parcial values (1);\nselect 1/0;\n");
    const error = await migrate(url(db), { dir: broken }).then(() => null, (e: Error) => e);
    expect(error?.message).toMatch(/^Falha na migração 0999_quebra\.sql: division by zero$/);
    expect(error?.message).not.toContain("postgres://");

    expect(await sql(db, "select to_regclass('green.parcial') as t")).toEqual([{ t: null }]);
    expect(await sql(db, "select name, checksum from green_migrations.applied order by name")).toEqual(before);
    expect(await sql(db, "select title from green.sources")).toEqual([{ title: "Origem que tem de continuar" }]);
    // A trava consultiva foi solta: outra tentativa, já sem o arquivo quebrado, não espera e não encontra nada pendente.
    expect(await sql("postgres", "select count(*)::int as n from pg_locks where locktype = 'advisory' and database = (select oid from pg_database where datname = $1)", [db])).toEqual([{ n: 0 }]);
    expect(await migrate(url(db))).toEqual([]);
  });

  it("migração já aplicada que foi editada para a execução antes de tocar em qualquer migração nova", async () => {
    const db = await newDatabase();
    await migrate(url(db), { dir: await folder({ until: BASE }) });
    const edited = await folder({ transform: (name, text) => (name === "0005_import_preview.sql" ? `${text}\n-- editada depois de aplicada\n` : text) });
    await expect(migrate(url(db), { dir: edited })).rejects.toThrow("Migração já aplicada foi alterada: 0005_import_preview.sql");
    expect((await sql(db, "select name from green_migrations.applied order by name")).map((r) => r.name)).toEqual(files.filter((name) => name <= BASE));
  });

  it("quebra de linha CRLF (clone no Windows) não muda a assinatura das migrações", async () => {
    const db = await newDatabase();
    await migrate(url(db), { dir: await folder() });
    const crlf = await folder({ transform: (_name, text) => text.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n") });
    expect(await migrate(url(db), { dir: crlf })).toEqual([]);
  });

  it("dois migradores ao mesmo tempo: um aplica tudo, o outro espera a trava e não aplica nada", async () => {
    const db = await newDatabase();
    const results = await Promise.all([migrate(url(db)), migrate(url(db))]);
    expect(results.map((applied) => applied.length).sort((a, b) => a - b)).toEqual([0, files.length]);
    expect((await sql(db, "select count(*)::int as n from green_migrations.applied"))[0]).toEqual({ n: files.length });
  });

  const TABLES = ["teams", "profiles", "clients", "leads", "sales", "commission_installments", "audit_logs"];
  const FIXTURE = `
    insert into green.teams (name) values ('Equipe da base antiga');
    insert into green.profiles (email, first_name, last_name, user_type, status) values ('base@example.test', 'Pessoa', 'Antiga', 'staff', 'active');
    insert into green.clients (name, document_type, document_number, status, notes) values ('Cliente Antigo', 'CPF', '52998224725', 'Ativo', 'Observação da versão publicada');
    insert into green.leads (client_id, notes, lives_qty, temperature, team_id, owner_id) select c.id, 'Lead da versão publicada', 3, 'quente', t.id, p.id from green.clients c, green.teams t, green.profiles p;
    insert into green.sales (client_id, lead_id, sale_date, sale_value, status, implantation_status, consultant_id, team_id, notes)
      select c.id, l.id, '2026-01-10', 1000.50, 'Vendida', 'pendente', p.id, t.id, 'Venda da versão publicada' from green.clients c, green.leads l, green.profiles p, green.teams t;
    insert into green.commission_installments (sale_id, due_month, due_year, expected_amount, status) select id, 2, 2026, 150.15, 'Previsto' from green.sales;
    insert into green.audit_logs (entity_type, entity_id, action, new_data) select 'sale', id, 'created', '{"origem":"base"}' from green.sales;`;

  /** Linhas e impressão digital das colunas que existiam na versão publicada: colunas acrescentadas depois não entram. */
  async function snapshot(db: string, columns?: Record<string, string[]>) {
    const found: Record<string, string[]> = columns ?? Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, (await sql<{ c: string }>(db, "select column_name as c from information_schema.columns where table_schema = 'green' and table_name = $1 order by ordinal_position", [table])).map((r) => r.c)])));
    const result: Record<string, { rows: number; md5: string }> = {};
    for (const table of TABLES) {
      const list = found[table]!.map((column) => `"${column}"`).join(", ");
      const [row] = await sql<{ n: number; h: string }>(db, `select count(*)::int as n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by id), '')) as h from (select ${list} from green.${table}) x`);
      result[table] = { rows: row!.n, md5: row!.h };
    }
    return { columns: found, result };
  }

  /** O esquema inteiro como texto estável: colunas, restrições, índices, políticas, RLS, gatilhos e privilégios dos dois papéis. */
  async function schema(db: string) {
    const parts = await Promise.all([
      sql<{ x: string }>(db, "select concat_ws('|', table_name, column_name, data_type, is_nullable, column_default) as x from information_schema.columns where table_schema = 'green' order by 1"),
      sql<{ x: string }>(db, "select concat_ws('|', conrelid::regclass, conname, pg_get_constraintdef(oid)) as x from pg_constraint where connamespace = 'green'::regnamespace order by 1"),
      sql<{ x: string }>(db, "select indexdef as x from pg_indexes where schemaname = 'green' order by 1"),
      sql<{ x: string }>(db, "select concat_ws('|', tablename, policyname, cmd, roles::text, qual, with_check) as x from pg_policies where schemaname = 'green' order by 1"),
      sql<{ x: string }>(db, "select concat_ws('|', relname, relrowsecurity) as x from pg_class where relnamespace = 'green'::regnamespace and relkind = 'r' order by 1"),
      sql<{ x: string }>(db, "select concat_ws('|', tgrelid::regclass, tgname) as x from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'green.%' order by 1"),
      sql<{ x: string }>(db, "select concat_ws('|', table_name, grantee, privilege_type) as x from information_schema.role_table_grants where table_schema = 'green' and grantee in ('green_api', 'green_worker') order by 1"),
    ]);
    return parts.map((rows) => rows.map((r) => r.x));
  }

  it(`atualizar de ${BASE} com dados: tudo o que existia continua igual e o esquema fica igual ao de um banco novo`, async () => {
    const upgraded = await newDatabase();
    await migrate(url(upgraded), { dir: await folder({ until: BASE }) });
    await sql(upgraded, FIXTURE);
    const before = await snapshot(upgraded);
    expect(Object.values(before.result).every((entry) => entry.rows === 1)).toBe(true);

    const applied = await migrate(url(upgraded));
    expect(applied).toEqual(files.filter((name) => name > BASE));
    expect(applied.length).toBeGreaterThan(0);

    const after = await snapshot(upgraded, before.columns);
    expect(after.result).toEqual(before.result);

    const fresh = await newDatabase();
    await migrate(url(fresh));
    expect(await schema(upgraded)).toEqual(await schema(fresh));
  });

  it("depois de atualizar, o banco aceita o uso normal: nova venda e baixa de parcela sobre os dados antigos", async () => {
    const db = await newDatabase();
    await migrate(url(db), { dir: await folder({ until: BASE }) });
    await sql(db, FIXTURE);
    await migrate(url(db));
    await sql(db, "update green.commission_installments set received_amount = 150.15, status = 'Recebido' where due_month = 2");
    const [row] = await sql<{ status: string; received: string }>(db, "select status, received_amount::text as received from green.commission_installments");
    expect(row).toEqual({ status: "Recebido", received: "150.15" });
    await sql(db, "insert into green.sales (client_id, sale_date, sale_value, status) select id, '2026-02-01', 10, 'Vendida' from green.clients");
    expect((await sql(db, "select count(*)::int as n from green.sales"))[0]).toEqual({ n: 2 });
  });
});
