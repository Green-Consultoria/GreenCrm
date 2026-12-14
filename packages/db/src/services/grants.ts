/** Acesso efetivo de cada pessoa e de onde vem, exceções com validade e simulação de mudanças. */
import { ALL_PERMISSION_KEYS, effectiveScopes, grants, knownScopes, parseDate, SCOPE_DOMAINS, SCOPE_LEVELS, toInt, type PermissionKey, type ScopeDomain, type ScopeLevel } from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit } from "./audit";
import { saveProfile } from "./users";

export type Origin = "administrador" | "exceção" | "pessoa" | "cargo" | "padrão";

const profileRow = (db: Db, id: number) =>
  db.one(
    `select p.id, trim(p.first_name || ' ' || p.last_name) as name, p.is_admin, p.status, p.permissions, p.scopes, p.scopes_inherited,
            r.id as role_id, r.name as role_name, r.permissions as role_permissions, r.scopes as role_scopes, r.scopes_inherited as role_scopes_inherited
       from green.profiles p left join green.access_roles r on r.id=p.role_id and not r.deleted
      where p.id=$1 and not p.deleted`,
    [id],
  );

export const listExceptions = (db: Db, profileId: number) =>
  db.query(
    `select e.id, e.kind, e.key, e.value, e.reason, e.valid_until, e.revoked_at, e.created_at,
            (e.revoked_at is null and (e.valid_until is null or e.valid_until > now())) as active,
            nullif(trim(u.first_name || ' ' || u.last_name), '') as created_by_name
       from green.access_exceptions e left join green.profiles u on u.id=e.created_by
      where e.profile_id=$1 order by e.id desc`,
    [profileId],
  );

const teamsOf = (db: Db, profileId: number) =>
  db.query(
    `select t.id, t.name, m.is_manager from green.team_members m join green.teams t on t.id=m.team_id and not t.deleted and t.active
      where m.profile_id=$1 and m.valid_from<=now() and (m.valid_until is null or m.valid_until>now()) order by t.name`,
    [profileId],
  );

/** O mesmo cálculo da sessão, com a origem de cada item. */
export async function effectiveAccess(db: Db, profileId: number) {
  const row = await profileRow(db, profileId);
  if (!row) throw notFound("Usuário inválido.");
  const exceptions = await listExceptions(db, profileId);
  const active = (kind: string) => Object.fromEntries(exceptions.filter((e) => e.active && e.kind === kind).map((e) => [e.key as string, e.value as string]));
  const byException = { permission: active("permission"), scope: active("scope") };
  const own = row.permissions as Row;
  const role = (row.role_permissions ?? {}) as Row;
  const merged = { ...role, ...own, ...byException.permission };

  const permissions = Object.fromEntries(
    ALL_PERMISSION_KEYS.map((key: PermissionKey) => {
      const origin: Origin = row.is_admin ? "administrador" : key in byException.permission ? "exceção" : key in own ? (row.role_id ? "pessoa" : "pessoa") : key in role ? "cargo" : "padrão";
      return [key, { allowed: row.is_admin || grants(merged, key), origin }];
    }),
  ) as Record<PermissionKey, { allowed: boolean; origin: Origin }>;

  const levels = effectiveScopes(row.is_admin, row.role_scopes, row.scopes, byException.scope);
  const scopes = Object.fromEntries(
    (Object.keys(SCOPE_DOMAINS) as ScopeDomain[]).map((domain) => {
      const origin: Origin =
        domain in byException.scope ? "exceção" : domain in knownScopes(row.scopes) ? "pessoa" : row.is_admin ? "administrador" : domain in knownScopes(row.role_scopes) ? "cargo" : "padrão";
      return [domain, { level: levels[domain], origin }];
    }),
  ) as Record<ScopeDomain, { level: ScopeLevel; origin: Origin }>;

  return {
    profile: { id: row.id, name: row.name, is_admin: row.is_admin, status: row.status, role_id: row.role_id, role_name: row.role_name },
    permissions,
    scopes,
    /** Alcance geral recebido na virada, ainda sem revisão. */
    inherited: (row.scopes_inherited && Object.keys(knownScopes(row.scopes)).length > 0) || (!Object.keys(knownScopes(row.scopes)).length && !!row.role_scopes_inherited),
    teams: await teamsOf(db, profileId),
    exceptions,
  };
}

export type EffectiveAccess = Awaited<ReturnType<typeof effectiveAccess>>;

/** Matriz de todas as pessoas, com o que merece revisão. */
export async function accessReport(db: Db) {
  const ids = await db.query("select id from green.profiles where not deleted and user_type='staff' order by green.fold(first_name), id");
  const people = [];
  for (const { id } of ids) {
    const access = await effectiveAccess(db, id as number);
    const warnings: string[] = [];
    const levels = Object.values(access.scopes).map((s) => s.level);
    if (access.profile.status === "active") {
      if (access.inherited) warnings.push("alcance geral herdado da virada: revisar");
      if (!access.profile.is_admin && access.permissions.green_crm_view.allowed && levels.every((l) => l === "none")) warnings.push("acessa o CRM mas não enxerga nenhum registro");
      if (access.scopes.carteira.level === "teams" && !access.teams.some((t) => t.is_manager)) warnings.push("alcance de equipe sem equipe gerenciada: vale como somente os próprios");
    }
    people.push({ ...access, warnings });
  }
  const admins = people.filter((p) => p.profile.is_admin && p.profile.status === "active").length;
  return { people, admins };
}

export const HISTORY_LIMIT = 200;

/** Quem mudou o quê em pessoas, cargos e equipes, do mais recente para o mais antigo. */
export const accessHistory = (db: Db) =>
  db.query(
    `select a.id, a.created_at, a.entity_type, a.entity_id, a.action, a.old_data, a.new_data,
            nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name,
            case a.entity_type
              when 'user' then (select trim(first_name || ' ' || last_name) from green.profiles where id=a.entity_id)
              when 'role' then (select name from green.access_roles where id=a.entity_id)
              else (select name from green.teams where id=a.entity_id)
            end as subject_name
       from green.audit_logs a left join green.profiles u on u.id=a.user_id
      where not a.deleted and a.entity_type in ('user','role','team')
      order by a.id desc limit ${HISTORY_LIMIT}`,
  );

const LEVEL_ORDER: ScopeLevel[] = ["none", "own", "teams", "all"];

function compare(before: EffectiveAccess, after: EffectiveAccess) {
  const gains: string[] = [];
  const losses: string[] = [];
  for (const key of ALL_PERMISSION_KEYS) {
    const [was, is] = [before.permissions[key].allowed, after.permissions[key].allowed];
    if (was !== is) (is ? gains : losses).push(key);
  }
  for (const domain of Object.keys(SCOPE_DOMAINS) as ScopeDomain[]) {
    const [was, is] = [before.scopes[domain].level, after.scopes[domain].level];
    if (was === is) continue;
    (LEVEL_ORDER.indexOf(is) > LEVEL_ORDER.indexOf(was) ? gains : losses).push(`${domain}: ${SCOPE_LEVELS[was]} → ${SCOPE_LEVELS[is]}`);
  }
  return { gains, losses };
}

/** Aplica a mudança, lê o resultado e desfaz: a simulação usa exatamente as regras que valeriam. */
export async function simulate(database: Db, input: Record<string, unknown>, actorId: number) {
  const id = toInt(input.id);
  class Rollback extends Error {
    constructor(readonly result: { gains: string[]; losses: string[] }) {
      super("rollback");
    }
  }
  try {
    await database.tx(async (db) => {
      const before = await effectiveAccess(db, id);
      await saveProfile(db, { ...input, password: undefined }, actorId);
      throw new Rollback(compare(before, await effectiveAccess(db, id)));
    });
  } catch (error) {
    if (error instanceof Rollback) return error.result;
    throw error;
  }
  throw new Error("simulação sem resultado");
}

export async function addException(database: Db, profileId: number, input: Record<string, unknown>, actorId: number): Promise<number> {
  if (profileId === actorId) throw new BusinessError("Você não pode criar exceção para o próprio acesso.", 403);
  const kind = input.kind === "scope" ? "scope" : "permission";
  const key = String(input.key ?? "");
  const value = String(input.value ?? "");
  const reason = String(input.reason ?? "").trim().slice(0, 500);
  if (kind === "permission" && (!(ALL_PERMISSION_KEYS as string[]).includes(key) || !["1", ""].includes(value))) throw new BusinessError("Permissão inválida.");
  if (kind === "scope" && !(key in knownScopes({ [key]: value }))) throw new BusinessError("Alcance inválido.");
  if (!reason) throw new BusinessError("Informe o motivo da exceção.");
  const until = input.valid_until ? parseDate(input.valid_until) : null;
  if (input.valid_until && !until) throw new BusinessError("Validade inválida.");

  return database.tx(async (db) => {
    if (!(await db.one("select 1 from green.profiles where id=$1 and not deleted for update", [profileId]))) throw notFound("Usuário inválido.");
    if (until && !(await db.one("select 1 where $1::date >= current_date", [until]))) throw new BusinessError("A validade não pode ser anterior a hoje.");
    await db.exec("update green.access_exceptions set revoked_at=now(), revoked_by=$4 where profile_id=$1 and kind=$2 and key=$3 and revoked_at is null", [profileId, kind, key, actorId]);
    // Vale até o fim do dia informado.
    const id = await db.insert("access_exceptions", { profile_id: profileId, kind, key, value, reason, valid_until: until ? `${until} 23:59:59` : null, created_by: actorId });
    await audit(db, "user", profileId, "access_exception_added", null, { kind, key, value, reason, valid_until: until }, actorId);
    return id;
  });
}

export async function revokeException(database: Db, exceptionId: number, actorId: number): Promise<void> {
  await database.tx(async (db) => {
    const row = await db.one("select * from green.access_exceptions where id=$1 and revoked_at is null for update", [exceptionId]);
    if (!row) throw notFound("Exceção inválida.");
    if (row.profile_id === actorId) throw new BusinessError("Você não pode alterar exceção do próprio acesso.", 403);
    await db.exec("update green.access_exceptions set revoked_at=now(), revoked_by=$2 where id=$1", [exceptionId, actorId]);
    await audit(db, "user", row.profile_id, "access_exception_revoked", { kind: row.kind, key: row.key, value: row.value }, null, actorId);
  });
}
