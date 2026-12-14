/**
 * Distribuição da fila (G22). A atribuição manual é a base; o rodízio é opcional por equipe e só roda quando
 * quem distribui pede. Sem pessoa elegível, a oportunidade continua na fila, à vista.
 */
import { firstContactDue, withinBusinessHours } from "@green/domain";
import { Where, type Database, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { listResponse, type ListSql } from "../paging";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { getCalendar, localNow } from "./calendar";
import { CLOSED_LEAD } from "./my-day";
import { leadWhere } from "./scope";
import { assign } from "./transfers";

const CURRENT = "m.valid_from <= now() and (m.valid_until is null or m.valid_until > now())";
const BATCH = 100;
const WAITING = `from green.leads l join green.clients c on c.id=l.client_id
  left join green.lead_statuses st on st.id=l.status_id and not st.deleted`;

const waitingWhere = (w: Where, viewer: Viewer) => `not l.deleted and l.owner_id is null and not ${CLOSED_LEAD} and (${leadWhere(w, viewer)})`;

function queueList(viewer: Viewer): ListSql {
  const w = new Where();
  const sql = `select l.id, l.lead_code, c.name as client_name, l.created_at, l.first_contact_at, so.title as source_title, st.title as status_title, t.name as team_name
     ${WAITING}
     left join green.sources so on so.id=l.source_id and not so.deleted
     left join green.teams t on t.id=l.team_id
    where ${waitingWhere(w, viewer)}`;
  return {
    sql, params: w.params, order: "x.created_at, x.id", tiebreak: "x.id", search: ["x.client_name", "x.lead_code"],
    sorts: { client_name: "green.fold(x.client_name)", created_at: "x.created_at" },
  };
}

/** Quem está esperando, há quanto tempo e até quando precisa do primeiro contato. */
export async function queue(db: Db, viewer: Viewer, input: Record<string, unknown>, at?: string) {
  const [calendar, now] = await Promise.all([getCalendar(db), localNow(db, at)]);
  return listResponse(db, viewer, "queue", queueList(viewer), input, (row: Row) => {
    const due = row.first_contact_at ? null : firstContactDue(row.created_at, calendar) || null;
    return { ...row, contact_due: due, contact_overdue: !!due && due < now };
  });
}

/** Equipes com rodízio ligado que a pessoa conduz. */
const rotationTeams = (db: Db, viewer: Viewer) =>
  db.query<{ id: number; name: string; load_limit: number }>(
    `select id, name, load_limit from green.teams where rotation and active and not deleted and ($1 or id = any($2::int[])) order by green.fold(name), id`,
    [viewer.scopes.carteira === "all", viewer.teams],
  );

const rotationMembers = (db: Db, teams: number[]) =>
  db.query<{ member_id: number; team_id: number; profile_id: number; name: string; available: boolean; open: number; last_assigned: string | null }>(
    `select m.id as member_id, m.team_id, m.profile_id, trim(p.first_name || ' ' || p.last_name) as name, m.available,
            (select count(*) ${WAITING} where l.owner_id=m.profile_id and not l.deleted and not ${CLOSED_LEAD}) as open,
            (select max(a.assigned_at) from green.leads a where a.owner_id=m.profile_id)::text as last_assigned
       from green.team_members m join green.profiles p on p.id=m.profile_id and p.status='active' and not p.deleted
      where m.team_id = any($1::int[]) and not m.is_manager and ${CURRENT}
      order by green.fold(p.first_name), m.id`,
    [teams],
  );

export async function overview(db: Db, viewer: Viewer, at?: string) {
  const teams = await rotationTeams(db, viewer);
  const [members, calendar, now] = await Promise.all([rotationMembers(db, teams.map((t) => t.id)), getCalendar(db), localNow(db, at)]);
  return {
    open_now: withinBusinessHours(now, calendar),
    teams: teams.map((team) => ({ ...team, members: members.filter((m) => m.team_id === team.id).map(({ team_id: _, last_assigned: __, ...m }) => m) })),
  };
}

/**
 * Entrega a fila, da entrada mais antiga para a mais nova, a quem está disponível, abaixo do limite e com
 * menos oportunidades abertas. Uma rodada por vez: duas pessoas pedindo juntas não entregam em dobro.
 */
export async function rotate(database: Database, viewer: Viewer, at?: string): Promise<{ assigned: number; waiting: number }> {
  return database.tx(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtextextended('green:rotation', 0))");
    const teams = await rotationTeams(db, viewer);
    if (!teams.length) throw new BusinessError("Nenhuma equipe sua usa rodízio. Distribua pela fila.");
    const calendar = await getCalendar(db);
    if (!withinBusinessHours(await localNow(db, at), calendar)) throw new BusinessError("Fora do expediente: a fila continua como está.", 409);

    const ids = teams.map((t) => t.id);
    const members = (await rotationMembers(db, ids)).filter((m) => m.available);
    const load = new Map(members.map((m) => [m.profile_id, m.open]));
    // Posição na vez: quem recebeu há mais tempo (ou nunca) vem primeiro.
    const turn = new Map([...members].sort((a, b) => (a.last_assigned ?? "").localeCompare(b.last_assigned ?? "") || a.profile_id - b.profile_id).map((m, i) => [m.profile_id, i]));
    let next = turn.size;

    const w = new Where();
    const where = waitingWhere(w, viewer);
    const rotating = w.param(ids);
    const leads = await db.query(
      `select l.id, l.owner_id, l.team_id ${WAITING} where ${where} and (l.team_id is null or l.team_id = any(${rotating}::int[]))
        order by l.created_at, l.id limit ${BATCH} for update of l skip locked`,
      w.params,
    );
    let assigned = 0;
    for (const lead of leads) {
      const [chosen] = members
        .filter((m) => (lead.team_id === null || m.team_id === lead.team_id) && load.get(m.profile_id)! < teams.find((t) => t.id === m.team_id)!.load_limit)
        .sort((a, b) => load.get(a.profile_id)! - load.get(b.profile_id)! || turn.get(a.profile_id)! - turn.get(b.profile_id)!);
      if (!chosen) continue;
      const team = teams.find((t) => t.id === chosen.team_id)!;
      await assign(db, viewer, { ...lead, owner_name: null }, chosen.profile_id, chosen.team_id, `Rodízio da ${team.name}`);
      load.set(chosen.profile_id, load.get(chosen.profile_id)! + 1);
      turn.set(chosen.profile_id, next++);
      assigned++;
    }

    const left = new Where();
    const waiting = (await db.one(`select count(*) as total ${WAITING} where ${waitingWhere(left, viewer)}`, left.params))!.total as number;
    return { assigned, waiting };
  });
}

/** Férias, folga ou licença: sai da vez sem sair da equipe. */
export async function setAvailability(database: Database, viewer: Viewer, memberId: number, available: unknown): Promise<void> {
  await database.tx(async (db) => {
    const member = await db.one(`select m.id, m.team_id, m.profile_id, m.available from green.team_members m where m.id=$1 and ${CURRENT} for update`, [memberId]);
    if (!member || !(viewer.scopes.carteira === "all" || viewer.teams.includes(member.team_id))) throw notFound("Pessoa não encontrada na equipe.");
    const value = ["1", 1, true].includes(available as string);
    await db.exec("update green.team_members set available=$2 where id=$1", [member.id, value]);
    await audit(db, "team", member.team_id, "member_availability", { available: member.available }, { profile_id: member.profile_id, available: value }, viewer.id);
  });
}
