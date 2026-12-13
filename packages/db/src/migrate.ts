import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import pg from "pg";
import { tlsOptions, type Db } from "./db";

export function findMigrationsDir(start = process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    const candidate = join(dir, "supabase", "migrations");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("Pasta supabase/migrations não encontrada.");
    dir = parent;
  }
}

export async function listMigrations(dir = findMigrationsDir()): Promise<string[]> {
  return (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
}

/** Migrações que o código traz e o banco ainda não tem. Sem acesso ao registro, contam todas. */
export async function pendingMigrations(db: Db, files: string[]): Promise<string[]> {
  try {
    const done = new Set((await db.query<{ name: string }>("select name from green_migrations.applied")).map((r) => r.name));
    return files.filter((f) => !done.has(f));
  } catch (error) {
    // Sem permissão, tabela ou schema: o banco é anterior a esta verificação.
    if (["42501", "42P01", "3F000"].includes((error as { code?: string }).code ?? "")) return files;
    throw error;
  }
}

/** Aplica cada migração uma única vez, em transação, sob trava consultiva. */
export async function migrate(connectionString: string, options: { dir?: string; ssl?: boolean } = {}): Promise<string[]> {
  const dir = options.dir ?? findMigrationsDir();
  const client = new pg.Client({ connectionString, ssl: options.ssl ? tlsOptions() : undefined });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query("select pg_advisory_lock(hashtext('green:migrate'))");
    await client.query(`create schema if not exists green_migrations;
      create table if not exists green_migrations.applied (name text primary key, checksum text not null, applied_at timestamptz not null default now());
      revoke all on schema green_migrations from public;`);
    const done = new Map<string, string>((await client.query("select name, checksum from green_migrations.applied")).rows.map((r) => [r.name, r.checksum]));
    const files = await listMigrations(dir);
    for (const file of files) {
      const sql = (await readFile(join(dir, file), "utf8")).replace(/\r\n/g, "\n");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = done.get(file);
      if (previous) {
        if (previous !== checksum) throw new Error(`Migração já aplicada foi alterada: ${file}`);
        continue;
      }
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into green_migrations.applied (name, checksum) values ($1,$2)", [file, checksum]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw new Error(`Falha na migração ${file}: ${(error as Error).message}`);
      }
      applied.push(file);
    }
  } finally {
    await client.query("select pg_advisory_unlock(hashtext('green:migrate'))").catch(() => {});
    await client.end();
  }
  return applied;
}
