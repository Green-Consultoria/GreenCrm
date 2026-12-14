/**
 * Recorte comum das listas (G39): busca, ordem, página e total saem do banco, por cima da consulta que já
 * aplicou o acesso. O que a consulta não devolve não entra na busca nem na ordenação.
 */
import { can, toInt } from "@green/domain";
import type { Db, Row } from "./db";
import { BusinessError } from "./errors";
import { audit } from "./services/audit";
import type { Viewer } from "./viewer";

export const PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
export const EXPORT_LIMIT = 10_000;

export interface ListSql {
  /** Consulta completa, já com o recorte de acesso e os filtros, sem "order by". */
  sql: string;
  params: unknown[];
  /** Ordem padrão sobre o resultado (apelido "x"). Precisa terminar em algo único. */
  order: string;
  /** Desempate usado quando a tela escolhe outra coluna. */
  tiebreak: string;
  /** Expressões percorridas pela busca da tabela. */
  search: string[];
  /** Nome da coluna na tela -> expressão de ordenação. */
  sorts: Record<string, string>;
  /** A consulta custa mais que a ordenação: total e página saem da mesma passada. */
  costly?: boolean;
}

export interface Page<T extends Row = Row> {
  data: T[];
  total: number;
  page: number;
  page_size: number;
}

/** O conjunto inteiro na ordem padrão: para quem precisa de todas as linhas (ficha, regras), nunca para tela de lista. */
export const all = <T extends Row = Row>(db: Db, list: ListSql): Promise<T[]> => db.query<T>(`select x.* from (${list.sql}) x order by ${list.order}`, list.params);

/** Datas como aparecem na tela, para a busca encontrar "15/01/2027". */
export const shownDate = (column: string) => `to_char(${column}, 'DD/MM/YYYY')`;

function filtered(list: ListSql, term: unknown): { from: string; params: unknown[] } {
  const params = [...list.params];
  const search = String(term ?? "").trim();
  let where = "";
  if (search && list.search.length) {
    params.push(search);
    where = ` where ${list.search.map((column) => `green.contains((${column})::text, $${params.length})`).join(" or ")}`;
  }
  return { from: `from (${list.sql}) x${where}`, params };
}

function ordering(list: ListSql, input: Record<string, unknown>): string {
  const key = String(input.ordem ?? "");
  if (!Object.hasOwn(list.sorts, key)) return list.order;
  return `${list.sorts[key]} ${input.dir === "desc" ? "desc" : "asc"} nulls last, ${list.tiebreak}`;
}

/** `known` é o total já calculado por quem chama, para não contar a mesma coisa duas vezes. */
export async function paged<T extends Row = Row>(db: Db, list: ListSql, input: Record<string, unknown> = {}, known?: number): Promise<Page<T>> {
  const size = Math.min(Math.max(toInt(input.tamanho) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const requested = Math.max(toInt(input.pagina) || 1, 1);
  const { from, params } = filtered(list, input.busca);
  const order = ordering(list, input);
  const count = async () => (await db.one(`select count(*) as total ${from}`, params))!.total as number;
  const fetch = (page: number, extra = "") => db.query<T>(`select x.*${extra} ${from} order by ${order} limit ${size} offset ${(page - 1) * size}`, params);
  // Página além do fim (filtro mudou, registro saiu) volta para a última existente.
  const last = (total: number) => Math.min(requested, Math.max(1, Math.ceil(total / size)));

  if (list.costly && known === undefined) {
    const rows = await fetch(requested, ", count(*) over() as list_total");
    if (rows.length) {
      const total = Number(rows[0]!.list_total);
      return { data: rows.map(({ list_total: _, ...row }) => row as T), total, page: requested, page_size: size };
    }
    const total = await count();
    return { data: total ? await fetch(last(total)) : [], total, page: last(total), page_size: size };
  }
  const total = known ?? (await count());
  return { data: await fetch(last(total)), total, page: last(total), page_size: size };
}

/**
 * Exportação: o mesmo recorte e a mesma ordem da tela, sem paginar. Exige a permissão de exportar e deixa
 * registro de quem levou, o quê e quantas linhas.
 */
export async function exported<T extends Row = Row>(db: Db, viewer: Viewer, entity: string, list: ListSql, input: Record<string, unknown> = {}): Promise<T[]> {
  if (!can(viewer, "green_crm_export")) throw new BusinessError("Sem permissão para exportar.", 403);
  const { from, params } = filtered(list, input.busca);
  const rows = await db.query<T>(`select x.* ${from} order by ${ordering(list, input)} limit ${EXPORT_LIMIT + 1}`, params);
  if (rows.length > EXPORT_LIMIT) throw new BusinessError(`A exportação passa de ${EXPORT_LIMIT} linhas. Use os filtros para reduzir o recorte.`, 422);
  // Os valores dos filtros podem ter nome ou telefone: o registro guarda só quais foram usados.
  const layout = ["exportar", "pagina", "tamanho", "ordem", "dir"];
  const used = Object.entries(input).filter(([key, value]) => !layout.includes(key) && String(value ?? "") !== "").map(([key]) => key);
  await audit(db, entity, 0, "list_exported", null, { total: rows.length, filtros: used }, viewer.id);
  return rows;
}

/** Rota de lista: `exportar=1` devolve o conjunto; sem isso, uma página. */
export async function listResponse<T extends Row = Row>(
  db: Db, viewer: Viewer, entity: string, list: ListSql, input: Record<string, unknown>, shape: (row: T) => Row = (row) => row, known?: number,
) {
  if (toInt(input.exportar)) return { data: (await exported<T>(db, viewer, entity, list, input)).map(shape) };
  const result = await paged<T>(db, list, input, known);
  return { ...result, data: result.data.map(shape) };
}
