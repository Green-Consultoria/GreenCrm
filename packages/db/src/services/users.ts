/** Manutenção dos perfis da equipe: dados, cargo, exceções de permissão, situação, vínculo com o Auth e sessões. */
import { ALL_PERMISSION_KEYS, effectivePermissions, grants, knownScopes, materializePermissions, toInt } from "@green/domain";
import type { Db } from "../db";
import { BusinessError, notFound } from "../errors";
import { hashPassword } from "../users";
import { audit, logChanges } from "./audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDITED = ["first_name", "last_name", "email", "is_admin", "status", "role_id", "permissions", "scopes", "auth_user_id"];
const known = (keys: unknown[]) => keys.map(String).filter((k) => (ALL_PERMISSION_KEYS as string[]).includes(k));
/** jsonb não preserva a ordem das chaves: compara sempre ordenado. */
const canonical = (p: Record<string, unknown> | null) => JSON.stringify(Object.fromEntries(Object.entries(p ?? {}).sort()));

export const listProfiles = (db: Db) =>
  db.query(
    `select id, first_name, last_name, email, user_type, is_admin, status, role_id, permissions, scopes, scopes_inherited, auth_user_id
       from green.profiles where not deleted order by green.fold(first_name), green.fold(last_name), id`,
  );

/** O que passa a valer quando o pedido não traz cargo nem permissões: nada muda para a pessoa. */
async function keptPermissions(db: Db, old: Record<string, any> | null, roleId: number | null): Promise<Record<string, unknown>> {
  if (!old) return roleId ? {} : materializePermissions([]);
  if (roleId === old.role_id) return old.permissions;
  // Trocou de cargo sem informar exceções: passa a valer o cargo novo.
  if (roleId) return {};
  // Saiu do cargo: congela o que a pessoa podia, para a ausência de flag não liberar mais nada.
  const role = await db.one("select permissions from green.access_roles where id=$1 and not deleted", [old.role_id]);
  const effective = effectivePermissions(role?.permissions, old.permissions);
  return materializePermissions(ALL_PERMISSION_KEYS.filter((k) => grants(effective, k)));
}

async function nextPermissions(db: Db, input: Record<string, unknown>, old: Record<string, any> | null, roleId: number | null) {
  if (roleId) {
    const exceptions = input.exceptions;
    if (!exceptions || typeof exceptions !== "object") return keptPermissions(db, old, roleId);
    return Object.fromEntries(known(Object.keys(exceptions)).map((k) => [k, ["1", 1, true].includes((exceptions as any)[k]) ? "1" : ""]));
  }
  // Como ao salvar um papel no legado: todas as flags passam a ser explícitas.
  if (Array.isArray(input.permissions)) return materializePermissions(known(input.permissions));
  return keptPermissions(db, old, roleId);
}

/**
 * Alcance gravado na pessoa. Informado, é o que vale (e deixa de ser "herdado"). Sem informar: fica como
 * está; trocando de cargo passa a valer o do cargo novo; saindo do cargo, congela o que o cargo dava.
 */
async function nextScopes(db: Db, input: Record<string, unknown>, old: Record<string, any> | null, roleId: number | null) {
  if (input.scopes && typeof input.scopes === "object") return { scopes: knownScopes(input.scopes), inherited: false };
  const kept = { scopes: knownScopes(old?.scopes), inherited: !!old?.scopes_inherited };
  if (!old || roleId === old.role_id) return kept;
  if (roleId) return { scopes: {}, inherited: false };
  const role = await db.one("select scopes from green.access_roles where id=$1 and not deleted", [old.role_id]);
  return { scopes: { ...knownScopes(role?.scopes), ...kept.scopes }, inherited: false };
}

export async function saveProfile(database: Db, input: Record<string, unknown>, actorId: number): Promise<number> {
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const old = id ? await db.one("select * from green.profiles where id=$1 and not deleted", [id]) : null;
    if (id && !old) throw notFound("Usuário inválido.");

    const email = String(input.email ?? "").trim().toLowerCase();
    const firstName = String(input.first_name ?? "").trim();
    if (!firstName) throw new BusinessError("Informe o nome.");
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new BusinessError("Informe um e-mail válido.");
    if (await db.one("select 1 from green.profiles where lower(email)=$1 and id<>$2 and not deleted", [email, id])) throw new BusinessError("Já existe um usuário com este e-mail.");
    const authUserId = String(input.auth_user_id ?? "").trim() || null;
    if (authUserId && !UUID.test(authUserId)) throw new BusinessError("O identificador do Supabase Auth deve ser um UUID.");
    if (authUserId && (await db.one("select 1 from green.profiles where auth_user_id=$1 and id<>$2", [authUserId, id]))) throw new BusinessError("Esta conta de acesso já está ligada a outro usuário.");

    const isAdmin = ["1", 1, true].includes(input.is_admin as string);
    const status = input.status === "inactive" ? "inactive" : "active";
    // Evita que o administrador se tranque fora.
    if (id === actorId && (!isAdmin || status !== "active")) throw new BusinessError("Você não pode remover o próprio acesso de administrador.");
    // Dois administradores rebaixando um ao outro ao mesmo tempo não podem deixar o sistema sem nenhum.
    if (old?.is_admin && old.status === "active" && (!isAdmin || status !== "active")) {
      await db.query("select pg_advisory_xact_lock(hashtextextended('green:administradores', 0))");
      if (!(await db.one("select 1 from green.profiles where is_admin and status='active' and not deleted and id<>$1 limit 1", [id]))) {
        throw new BusinessError("É preciso manter pelo menos um administrador ativo.", 409);
      }
    }

    // Pedido sem o campo não mexe no cargo; campo vazio tira o cargo.
    const roleId = input.role_id === undefined ? (old?.role_id ?? null) : toInt(input.role_id) || null;
    if (roleId && !(await db.one("select 1 from green.access_roles where id=$1 and not deleted", [roleId]))) throw new BusinessError("Cargo inválido.");
    const scopes = await nextScopes(db, input, old, roleId);
    if (id === actorId && canonical(scopes.scopes) !== canonical(knownScopes(old!.scopes))) throw new BusinessError("Você não pode alterar o próprio alcance.", 403);
    const data = {
      first_name: firstName,
      last_name: String(input.last_name ?? "").trim(),
      email,
      is_admin: isAdmin,
      status,
      auth_user_id: authUserId,
      role_id: roleId,
      permissions: canonical(await nextPermissions(db, input, old, roleId)),
      scopes: canonical(scopes.scopes),
      scopes_inherited: scopes.inherited,
    };

    let saveId = id;
    if (id) await db.update("profiles", id, data);
    else saveId = await db.insert("profiles", data);

    const password = String(input.password ?? "");
    if (password) {
      if (password.length < 10) throw new BusinessError("A senha precisa de pelo menos 10 caracteres.");
      await db.query(
        "insert into green.local_credentials (profile_id, password_hash) values ($1,$2) on conflict (profile_id) do update set password_hash=excluded.password_hash, updated_at=now()",
        [saveId, await hashPassword(password)],
      );
    }

    const previous = old ? { ...old, permissions: canonical(old.permissions), scopes: canonical(old.scopes) } : {};
    await logChanges(db, "user", saveId, previous, Object.fromEntries(AUDITED.map((k) => [k, data[k as keyof typeof data]])), actorId, id ? "user_updated" : "user_created");
    // Só o fato, nunca o valor: redefinir o acesso de outra pessoa precisa ficar rastreável (D-023).
    if (password) await audit(db, "user", saveId, "password_set", null, { password: "redefinida" }, actorId);
    return saveId;
  });
}

export async function revokeSessions(database: Db, id: number, actorId: number) {
  return database.tx(async (db) => {
    if (!(await db.exec("update green.profiles set sessions_revoked_at=now() where id=$1 and not deleted", [id]))) throw notFound("Usuário inválido.");
    await logChanges(db, "user", id, {}, { sessions: "revoked" }, actorId, "sessions_revoked");
  });
}
