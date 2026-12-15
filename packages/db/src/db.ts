import pg from "pg";

// Datas civis como texto "AAAA-MM-DD"; instantes como "AAAA-MM-DD HH:MM:SS" no fuso da sessão
// (mesmo formato que o PHP entregava às telas); numeric permanece texto (sem ponto flutuante).
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1114, (v) => v.slice(0, 19));
pg.types.setTypeParser(1184, (v) => v.slice(0, 19));
pg.types.setTypeParser(20, (v) => Number(v));

export type Row = Record<string, any>;
export type Params = readonly unknown[];

export interface Db {
  query<T extends Row = Row>(sql: string, params?: Params): Promise<T[]>;
  one<T extends Row = Row>(sql: string, params?: Params): Promise<T | null>;
  exec(sql: string, params?: Params): Promise<number>;
  insert(table: string, data: Row): Promise<number>;
  update(table: string, id: number, data: Row): Promise<number>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/**
 * Padrão de "contém" para `green.fold(coluna) like green.fold($n)`: a forma que os índices de trigramas
 * atendem. `%`, `_` e a barra digitados valem como texto.
 */
export const likeTerm = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`;

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (name: string) => {
  if (!IDENT.test(name)) throw new Error(`Identificador inválido: ${name}`);
  return `"${name}"`;
};

type Runner = { query(sql: string, params?: any[]): Promise<pg.QueryResult<any>> };

function wrap(runner: Runner, tx: Db["tx"] | null): Db {
  const db: Db = {
    async query<T extends Row>(sql: string, params: Params = []) {
      return (await runner.query(sql, params as any[])).rows as T[];
    },
    async one<T extends Row>(sql: string, params: Params = []): Promise<T | null> {
      return ((await runner.query(sql, params as any[])).rows[0] as T) ?? null;
    },
    async exec(sql: string, params: Params = []) {
      return (await runner.query(sql, params as any[])).rowCount ?? 0;
    },
    async insert(table: string, data: Row) {
      const keys = Object.keys(data).filter((k) => data[k] !== undefined);
      const sql = `insert into green.${ident(table)} (${keys.map(ident).join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`;
      const result = await runner.query(sql, keys.map((k) => data[k]));
      return Number(result.rows[0].id);
    },
    async update(table: string, id: number, data: Row) {
      const keys = Object.keys(data).filter((k) => data[k] !== undefined);
      if (!keys.length) return 0;
      const sql = `update green.${ident(table)} set ${keys.map((k, i) => `${ident(k)}=$${i + 1}`).join(",")} where id=$${keys.length + 1}`;
      return (await runner.query(sql, [...keys.map((k) => data[k]), id])).rowCount ?? 0;
    },
    tx(fn) {
      return tx ? tx(fn) : fn(db);
    },
  };
  return db;
}

export interface PoolOptions {
  connectionString: string;
  timeZone?: string;
  max?: number;
  ssl?: boolean;
  /** Uma consulta que passa disso é cancelada pelo banco (G41). Sem valor (ou 0), sem limite: é o caso da migração e da carga do legado. */
  statementTimeoutMs?: number;
  /** Espera por trava de outra transação antes de desistir. Sem valor (ou 0), sem limite. */
  lockTimeoutMs?: number;
}

export type Database = Db & { pool: pg.Pool; close(): Promise<void> };

/** TLS sempre verificado. DATABASE_CA (PEM) cobre provedores com autoridade própria, como o Supabase. */
export const tlsOptions = () => ({ rejectUnauthorized: true, ca: process.env.DATABASE_CA?.replaceAll("\\n", "\n") || undefined });

export function createDatabase({ connectionString, timeZone = "America/Sao_Paulo", max = 10, ssl, statementTimeoutMs = 0, lockTimeoutMs = 0 }: PoolOptions): Database {
  if (!/^[A-Za-z0-9_+\-/]+$/.test(timeZone)) throw new Error("Fuso horário inválido.");
  const limit = (value: number, name: string) => {
    if (!Number.isInteger(value) || value < 0 || value > 3_600_000) throw new Error(`${name} inválido.`);
    return value;
  };
  const pool = new pg.Pool({
    connectionString,
    max,
    // Requer conexão direta ou pooler em modo de sessão.
    // Limites no banco, e não só no cliente: uma consulta lenta ou uma trava esquecida não prende a conexão para sempre.
    options: [
      `-c search_path=green,public -c TimeZone=${timeZone}`,
      statementTimeoutMs ? `-c statement_timeout=${limit(statementTimeoutMs, "statementTimeoutMs")} -c idle_in_transaction_session_timeout=${Math.max(statementTimeoutMs * 2, 120_000)}` : "",
      lockTimeoutMs ? `-c lock_timeout=${limit(lockTimeoutMs, "lockTimeoutMs")}` : "",
    ].filter(Boolean).join(" "),
    ssl: ssl ? tlsOptions() : undefined,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });
  pool.on("error", () => {
    /* conexões ociosas derrubadas pelo servidor são recriadas pelo pool */
  });

  const transaction: Db["tx"] = async (fn) => {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query("begin");
      const result = await fn(wrap(client, null));
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {
        broken = true;
      });
      throw error;
    } finally {
      client.release(broken);
    }
  };

  return Object.assign(wrap(pool, transaction), { pool, close: () => pool.end() });
}

/** Acumulador de filtros parametrizados. */
export class Where {
  readonly clauses: string[] = [];
  /** Uma subconsulta recebe os parâmetros da consulta de fora, para a numeração continuar. */
  constructor(readonly params: unknown[] = []) {}
  param(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }
  add(clause: string): this {
    this.clauses.push(clause);
    return this;
  }
  and(): string {
    return this.clauses.map((c) => ` and (${c})`).join("");
  }
}
