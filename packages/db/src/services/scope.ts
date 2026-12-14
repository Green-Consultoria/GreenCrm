/**
 * Alcance por carteira. Cada função devolve a condição SQL do que a pessoa enxerga, para entrar no "where"
 * antes de contar, somar, ordenar e paginar. Fora do alcance, o registro se comporta como inexistente.
 */
import { can, type ScopeLevel } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { Viewer } from "../viewer";

const members = (teams: string) =>
  `select m.profile_id from green.team_members m where m.team_id = any(${teams}) and m.valid_from <= now() and (m.valid_until is null or m.valid_until > now())`;

/** A primeira coluna de dono decide a equipe de registros antigos, gravados sem equipe. */
function owned(w: Where, viewer: Viewer, level: ScopeLevel, owners: string[], team: string): string {
  if (level === "all") return "true";
  if (level === "none") return "false";
  const me = w.param(viewer.id);
  const own = owners.map((column) => `${column} = ${me}`).join(" or ");
  if (level === "own" || !viewer.teams.length) return own;
  const teams = `${w.param(viewer.teams)}::int[]`;
  return `${own} or ${team} = any(${teams}) or (${team} is null and ${owners[0]} in (${members(teams)}))`;
}

/** Oportunidades. A fila sem dono e sem equipe aparece para o gerente que distribui. */
export function leadWhere(w: Where, viewer: Viewer, alias = "l"): string {
  const level = viewer.scopes.carteira;
  const sql = owned(w, viewer, level, [`${alias}.owner_id`], `${alias}.team_id`);
  if (level !== "teams" || !viewer.teams.length || !can(viewer, "green_crm_transfer_leads")) return sql;
  return `${sql} or (${alias}.owner_id is null and ${alias}.team_id is null)`;
}

/** Vendas e implantação. */
export function saleWhere(w: Where, viewer: Viewer, alias = "s"): string {
  return owned(w, viewer, viewer.scopes.vendas, [`${alias}.consultant_id`, `${alias}.implantation_owner_id`], `${alias}.team_id`);
}

/** Comissões herdam a venda e exigem a permissão de ver valores. */
export function financeWhere(w: Where, viewer: Viewer, alias = "s"): string {
  if (!can(viewer, "green_crm_view_commissions")) return "false";
  return owned(w, viewer, viewer.scopes.financeiro, [`${alias}.consultant_id`], `${alias}.team_id`);
}

/** Tarefa vinculada exige acesso ao pai; a geral respeita quem responde por ela. */
export function taskWhere(w: Where, viewer: Viewer, alias = "t"): string {
  const level = viewer.scopes.carteira;
  if (level === "all" && viewer.scopes.vendas === "all") return "true";
  if (level === "none" && viewer.scopes.vendas === "none") return "false";
  // Parâmetro que não entra no texto derruba a consulta: só é criado quando usado.
  let general = "true";
  if (level !== "all") {
    const me = w.param(viewer.id);
    general = `${alias}.responsible_id = ${me} or ${alias}.created_by = ${me}`;
    if (level === "teams" && viewer.teams.length) general += ` or ${alias}.responsible_id in (${members(`${w.param(viewer.teams)}::int[]`)})`;
  }
  return `(${alias}.lead_id is not null and exists (select 1 from green.leads tl where tl.id = ${alias}.lead_id and (${leadWhere(w, viewer, "tl")})))
    or (${alias}.lead_id is null and ${alias}.sale_id is not null and exists (select 1 from green.sales ts where ts.id = ${alias}.sale_id and (${saleWhere(w, viewer, "ts")})))
    or (${alias}.lead_id is null and ${alias}.sale_id is null and (${general}))`;
}

/** Cadastro da pessoa: visível a quem tem alguma oportunidade ou venda dela. */
export function clientWhere(w: Where, viewer: Viewer, alias = "c"): string {
  if (viewer.scopes.carteira === "all") return "true";
  return `exists (select 1 from green.leads cl where cl.client_id = ${alias}.id and not cl.deleted and (${leadWhere(w, viewer, "cl")}))
    or exists (select 1 from green.sales cs where cs.client_id = ${alias}.id and not cs.deleted and (${saleWhere(w, viewer, "cs")}))`;
}

/** O cadastro tem registros fora do alcance de quem pede: nome e documento ficam protegidos. */
export async function sharedBeyond(db: Db, viewer: Viewer, clientId: number): Promise<boolean> {
  if (viewer.scopes.carteira === "all" && viewer.scopes.vendas === "all") return false;
  const w = new Where();
  const id = w.param(clientId);
  const lead = leadWhere(w, viewer, "cl");
  const sale = saleWhere(w, viewer, "cs");
  const row = await db.one(
    `select exists (select 1 from green.leads cl where cl.client_id = ${id} and not cl.deleted and not coalesce((${lead}), false))
         or exists (select 1 from green.sales cs where cs.client_id = ${id} and not cs.deleted and not coalesce((${sale}), false)) as shared`,
    w.params,
  );
  return row!.shared as boolean;
}

const guard = async (db: Db, table: string, alias: string, id: number, build: (w: Where) => string, message: string, lock: boolean): Promise<Row> => {
  const w = new Where();
  const key = w.param(id);
  w.add(build(w));
  const row = id > 0 ? await db.one(`select ${alias}.* from green.${table} ${alias} where ${alias}.id = ${key} and not ${alias}.deleted${w.and()}${lock ? ` for update of ${alias}` : ""}`, w.params) : null;
  if (!row) throw notFound(message);
  return row;
};

export const guardSale = (db: Db, viewer: Viewer, id: number, { lock = false, message = "Venda inválida." } = {}) =>
  guard(db, "sales", "s", id, (w) => saleWhere(w, viewer), message, lock);

/** Para escrever em comissões: o alcance é o financeiro. */
export const guardFinance = (db: Db, viewer: Viewer, saleId: number, { lock = false, message = "Venda inválida." } = {}) =>
  guard(db, "sales", "s", saleId, (w) => financeWhere(w, viewer), message, lock);

export const guardClient = (db: Db, viewer: Viewer, id: number, message = "Cliente inválido.") =>
  guard(db, "clients", "c", id, (w) => clientWhere(w, viewer), message, false);

/**
 * Para quem a pessoa pode entregar um registro: com alcance total, qualquer membro ativo; senão ela mesma,
 * quem está nas equipes que gerencia e os gerentes das equipes em que está.
 */
export async function assignableMembers(db: Db, viewer: Viewer, level: ScopeLevel = viewer.scopes.carteira): Promise<{ id: number; name: string }[]> {
  const all = level === "all";
  return db.query(
    `select p.id, trim(p.first_name || ' ' || p.last_name) as name from green.profiles p
      where p.status='active' and p.user_type='staff' and not p.deleted
        ${all ? "" : `and (p.id = $1 or p.id in (${members("$2::int[]")})
          or p.id in (select g.profile_id from green.team_members g join green.team_members mine on mine.team_id = g.team_id and mine.profile_id = $1
                       where g.is_manager and g.valid_from <= now() and (g.valid_until is null or g.valid_until > now())
                         and mine.valid_from <= now() and (mine.valid_until is null or mine.valid_until > now())))`}
      order by p.first_name, p.last_name, p.id`,
    all ? [] : [viewer.id, viewer.teams],
  );
}

export async function requireAssignee(db: Db, viewer: Viewer, userId: number, level?: ScopeLevel): Promise<void> {
  if (!(await assignableMembers(db, viewer, level)).some((m) => m.id === userId)) throw new BusinessError("Responsável inválido.");
}

/** Equipe que responde por quem passa a cuidar do registro. */
export async function teamOf(db: Db, profileId: number | null | undefined): Promise<number | null> {
  if (!profileId) return null;
  const row = await db.one(
    `select m.team_id from green.team_members m join green.teams t on t.id = m.team_id and not t.deleted and t.active
      where m.profile_id = $1 and m.valid_from <= now() and (m.valid_until is null or m.valid_until > now())
      order by m.is_manager, m.valid_from, m.id limit 1`,
    [profileId],
  );
  return row?.team_id ?? null;
}
