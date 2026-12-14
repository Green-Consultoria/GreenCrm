/** Equipes com vigência e gerentes. Sair de uma equipe corta o alcance já na consulta seguinte. */
import { toInt } from "@green/domain";
import type { Db } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit, logChanges } from "./audit";

const CURRENT = "m.valid_from <= now() and (m.valid_until is null or m.valid_until > now())";

export async function listTeams(db: Db) {
  const teams = await db.query("select id, name, active, rotation, load_limit from green.teams where not deleted order by green.fold(name), id");
  const members = await db.query(
    `select m.id, m.team_id, m.profile_id, m.is_manager, m.valid_from, m.valid_until, (${CURRENT}) as current,
            trim(p.first_name || ' ' || p.last_name) as name, (p.status = 'active' and not p.deleted) as active
       from green.team_members m join green.profiles p on p.id = m.profile_id
      order by m.is_manager desc, green.fold(p.first_name), m.id`,
  );
  const queue = (await db.one("select count(*) as total from green.leads where owner_id is null and not deleted"))!.total as number;
  return {
    data: teams.map((team) => {
      const own = members.filter((m) => m.team_id === team.id);
      return {
        ...team,
        members: own.filter((m) => m.current),
        history: own.filter((m) => !m.current),
        without_manager: team.active && !own.some((m) => m.current && m.is_manager && m.active),
      };
    }),
    ownerless_leads: queue,
  };
}

export async function saveTeam(database: Db, input: Record<string, unknown>, actorId: number): Promise<number> {
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const old = id ? await db.one("select name, active, rotation, load_limit from green.teams where id=$1 and not deleted for update", [id]) : null;
    if (id && !old) throw notFound("Equipe inválida.");
    const name = String(input.name ?? "").trim();
    if (!name) throw new BusinessError("Informe o nome da equipe.");
    if (await db.one("select 1 from green.teams where green.fold(name)=green.fold($1) and id<>$2 and not deleted", [name, id])) throw new BusinessError("Já existe uma equipe com este nome.");
    const flag = (value: unknown, current: boolean) => (value === undefined ? current : !["0", 0, false, ""].includes(value as string));
    const active = flag(input.active, old?.active ?? true);
    const rotation = flag(input.rotation, old?.rotation ?? false);
    const load_limit = input.load_limit === undefined || input.load_limit === "" ? (old?.load_limit ?? 20) : toInt(input.load_limit);
    if (load_limit < 1 || load_limit > 500) throw new BusinessError("O limite de oportunidades abertas vai de 1 a 500.");
    const data = { name, active, rotation, load_limit };
    const saveId = id || (await db.insert("teams", { ...data, created_by: actorId, updated_by: actorId }));
    if (id) await db.update("teams", id, { ...data, updated_by: actorId });
    await logChanges(db, "team", saveId, old ?? {}, data, actorId, id ? "team_updated" : "team_created");
    return saveId;
  });
}

/** Entrar de novo ou mudar o papel encerra o vínculo anterior: o histórico fica. */
export async function addMember(database: Db, teamId: number, input: Record<string, unknown>, actorId: number): Promise<number> {
  return database.tx(async (db) => {
    if (!(await db.one("select 1 from green.teams where id=$1 and not deleted for update", [teamId]))) throw notFound("Equipe inválida.");
    const profileId = toInt(input.profile_id);
    if (!(await db.one("select 1 from green.profiles where id=$1 and not deleted and user_type='staff' and status='active'", [profileId]))) throw new BusinessError("Escolha uma pessoa ativa da equipe.");
    const isManager = ["1", 1, true].includes(input.is_manager as string);
    const current = await db.one("select id, is_manager from green.team_members where team_id=$1 and profile_id=$2 and valid_until is null", [teamId, profileId]);
    if (current?.is_manager === isManager) return current.id as number;
    if (current) await db.exec("update green.team_members set valid_until=now() where id=$1", [current.id]);
    const id = await db.insert("team_members", { team_id: teamId, profile_id: profileId, is_manager: isManager, created_by: actorId });
    await audit(db, "team", teamId, "team_member_added", null, { profile_id: profileId, is_manager: isManager }, actorId);
    return id;
  });
}

export async function endMember(database: Db, memberId: number, actorId: number): Promise<void> {
  await database.tx(async (db) => {
    const member = await db.one("select * from green.team_members where id=$1 and valid_until is null for update", [memberId]);
    if (!member) throw notFound("Vínculo inválido.");
    await db.exec("update green.team_members set valid_until=now() where id=$1", [memberId]);
    // Registros antigos sem equipe ficam marcados com a que a pessoa integrava.
    await db.exec("update green.leads set team_id=$2 where owner_id=$1 and team_id is null", [member.profile_id, member.team_id]);
    await db.exec("update green.sales set team_id=$2 where consultant_id=$1 and team_id is null", [member.profile_id, member.team_id]);
    await audit(db, "team", member.team_id, "team_member_removed", { profile_id: member.profile_id, is_manager: member.is_manager }, null, actorId);
  });
}
