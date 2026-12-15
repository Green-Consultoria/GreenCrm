/**
 * Ensaio de backup e restauração (G42), só para base sintética e banco descartável.
 *
 * O backup de produção é o do provedor (Supabase) ou `pg_dump`, descrito em docs/RECUPERACAO.md. Este módulo existe para
 * provar, sem depender de binários externos, o que a aplicação exige de qualquer restauração: todas as tabelas voltam
 * iguais, os IDs são preservados (a cifra do cofre amarra cada valor ao ID do registro), as sequências seguem depois do
 * maior ID, as migrações constam como aplicadas e as permissões do banco continuam as das migrações.
 *
 * O arquivo gerado contém dado pessoal e senhas cifradas. Nada aqui é para rodar contra dados reais: não há comando de
 * `package.json` que aponte para este módulo com uma URL de produção, e o ensaio cria o próprio cluster.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Database, Db } from "@green/db";

export interface Manifest {
  format: 1;
  created_at: string;
  server: string;
  migrations: string[];
  /** Ordem de carga: cada tabela depois das que ela referencia. */
  order: string[];
  tables: Record<string, { rows: number; sha256: string; file: string }>;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (name: string) => {
  if (!IDENT.test(name)) throw new Error(`Identificador inválido: ${name}`);
  return name;
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const tablesOf = async (db: Db) =>
  (await db.query<{ name: string }>("select c.relname as name from pg_class c where c.relnamespace = 'green'::regnamespace and c.relkind = 'r' order by 1")).map((row) => ident(row.name));

/** Ordem topológica pelas chaves estrangeiras. Ciclo é erro: nada é carregado fora de ordem em silêncio. */
async function loadOrder(db: Db): Promise<string[]> {
  const tables = await tablesOf(db);
  const edges = await db.query<{ child: string; parent: string }>(
    `select c1.relname as child, c2.relname as parent from pg_constraint k
       join pg_class c1 on c1.oid = k.conrelid join pg_class c2 on c2.oid = k.confrelid
      where k.contype = 'f' and c1.relnamespace = 'green'::regnamespace and c2.relnamespace = 'green'::regnamespace and c1.oid <> c2.oid`,
  );
  const pending = new Map(tables.map((table) => [table, new Set(edges.filter((edge) => edge.child === table).map((edge) => edge.parent))]));
  const order: string[] = [];
  while (pending.size) {
    const ready = [...pending].filter(([, parents]) => [...parents].every((parent) => !pending.has(parent))).map(([table]) => table).sort();
    if (!ready.length) throw new Error(`Chaves estrangeiras em ciclo: ${[...pending.keys()].join(", ")}`);
    for (const table of ready) {
      order.push(table);
      pending.delete(table);
    }
  }
  return order;
}

export async function dumpLogical(db: Db, dir: string): Promise<Manifest> {
  await mkdir(dir, { recursive: true });
  const order = await loadOrder(db);
  const tables: Manifest["tables"] = {};
  for (const name of order) {
    // `to_jsonb(...)::text` mantém o número exato (numeric) e o instante com fuso; a ordem fixa deixa o arquivo reproduzível.
    const rows = await db.query<{ j: string }>(`select to_jsonb(t)::text as j from green.${name} t order by to_jsonb(t)::text`);
    const body = rows.map((row) => row.j).join("\n") + (rows.length ? "\n" : "");
    await writeFile(join(dir, `${name}.ndjson`), body);
    tables[name] = { rows: rows.length, sha256: sha(body), file: `${name}.ndjson` };
  }
  const manifest: Manifest = {
    format: 1,
    created_at: new Date().toISOString(),
    server: (await db.one("select version() as v"))!.v as string,
    migrations: (await db.query<{ name: string }>("select name from green_migrations.applied order by name")).map((row) => row.name),
    order,
    tables,
  };
  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

/**
 * Carrega o backup num banco recém-migrado e vazio. Recusa arquivo adulterado ou incompleto, banco de outra versão e banco
 * que já tem dado: restaurar por cima de uma base em uso é decisão de quem opera, não efeito colateral.
 */
export async function restoreLogical(target: Database, dir: string): Promise<{ tables: number; rows: number }> {
  const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as Manifest;
  if (manifest.format !== 1) throw new Error("Formato de backup desconhecido.");
  const files = new Map<string, string>();
  for (const name of manifest.order) {
    const entry = manifest.tables[name];
    if (!entry) throw new Error(`Tabela ${name} ausente do manifesto.`);
    const body = await readFile(join(dir, entry.file), "utf8").catch(() => {
      throw new Error(`Arquivo ${entry.file} ausente.`);
    });
    if (sha(body) !== entry.sha256) throw new Error(`Arquivo ${entry.file} não confere com o manifesto.`);
    if (body.split("\n").filter(Boolean).length !== entry.rows) throw new Error(`Arquivo ${entry.file} com número de linhas diferente do manifesto.`);
    files.set(name, body);
  }

  const applied = (await target.query<{ name: string }>("select name from green_migrations.applied order by name")).map((row) => row.name);
  if (JSON.stringify(applied) !== JSON.stringify(manifest.migrations)) throw new Error("O banco de destino precisa estar na mesma versão de migração do backup.");
  const existing = await tablesOf(target);
  if (JSON.stringify([...existing].sort()) !== JSON.stringify([...manifest.order].sort())) throw new Error("O banco de destino tem tabelas diferentes das do backup.");
  for (const name of existing) {
    if ((await target.one(`select 1 from green.${name} limit 1`))) throw new Error(`O banco de destino não está vazio (${name}).`);
  }

  let rows = 0;
  await target.tx(async (db) => {
    for (const name of manifest.order) await db.exec(`alter table green.${name} disable trigger user`);
    for (const name of manifest.order) {
      const lines = files.get(name)!.split("\n").filter(Boolean);
      if (!lines.length) continue;
      // Uma instrução por tabela: o JSON vai como texto e só vira registro dentro do banco, sem passar por número do JavaScript.
      await db.exec(`insert into green.${name} overriding system value select * from jsonb_populate_recordset(null::green.${name}, $1::jsonb)`, [`[${lines.join(",")}]`]);
      rows += lines.length;
    }
    for (const name of manifest.order) await db.exec(`alter table green.${name} enable trigger user`);
    // As sequências recomeçam depois do maior ID: o próximo cadastro não colide com um registro restaurado.
    const serials = await db.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
        where table_schema = 'green' and (is_identity = 'YES' or column_default like 'nextval(%')`,
    );
    for (const { table_name, column_name } of serials) {
      await db.exec(
        `select setval(pg_get_serial_sequence('green.${ident(table_name)}', '${ident(column_name)}'), greatest(coalesce(max(${ident(column_name)}), 0), 1), max(${ident(column_name)}) is not null) from green.${ident(table_name)}`,
      );
    }
  });
  return { tables: manifest.order.length, rows };
}

/** Linhas e impressão digital de cada tabela, mais as migrações aplicadas: duas bases iguais dão o mesmo resultado. */
export async function fingerprint(db: Db): Promise<Record<string, { rows: number; md5: string }>> {
  const result: Record<string, { rows: number; md5: string }> = {};
  for (const name of await tablesOf(db)) {
    const row = (await db.one(`select count(*)::int as n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by to_jsonb(x)::text), '')) as h from green.${name} x`))!;
    result[name] = { rows: row.n as number, md5: row.h as string };
  }
  const migrations = await db.query<{ name: string }>("select name from green_migrations.applied order by name");
  result["green_migrations.applied"] = { rows: migrations.length, md5: sha(migrations.map((row) => row.name).join("|")) };
  return result;
}
