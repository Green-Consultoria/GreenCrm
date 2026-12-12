/** Manutenção dos perfis da equipe: dados, permissões, situação, vínculo com o Auth e sessões. */
import { ALL_PERMISSION_KEYS, materializePermissions, toInt } from "@green/domain";
import type { Db } from "../db";
import { BusinessError, notFound } from "../errors";
import { hashPassword } from "../users";
import { logChanges } from "./audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDITED = ["first_name", "last_name", "email", "is_admin", "status", "permissions", "auth_user_id"];
/** jsonb não preserva a ordem das chaves: compara sempre ordenado. */
const canonical = (p: Record<string, unknown> | null) => JSON.stringify(Object.fromEntries(Object.entries(p ?? {}).sort()));

export const listProfiles = (db: Db) =>
  db.query(
    `select id, first_name, last_name, email, user_type, is_admin, status, permissions, auth_user_id
       from green.profiles where not deleted order by green.fold(first_name), green.fold(last_name), id`,
  );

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

    const granted = Array.isArray(input.permissions) ? input.permissions.map(String).filter((k) => (ALL_PERMISSION_KEYS as string[]).includes(k)) : [];
    const data = {
      first_name: firstName,
      last_name: String(input.last_name ?? "").trim(),
      email,
      is_admin: isAdmin,
      status,
      auth_user_id: authUserId,
      // Como ao salvar um papel no legado: todas as flags passam a ser explícitas.
      permissions: canonical(materializePermissions(granted)),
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

    const previous = old ? { ...old, permissions: canonical(old.permissions) } : {};
    await logChanges(db, "user", saveId, previous, Object.fromEntries(AUDITED.map((k) => [k, data[k as keyof typeof data]])), actorId, id ? "user_updated" : "user_created");
    return saveId;
  });
}

export async function revokeSessions(database: Db, id: number, actorId: number) {
  return database.tx(async (db) => {
    if (!(await db.exec("update green.profiles set sessions_revoked_at=now() where id=$1 and not deleted", [id]))) throw notFound("Usuário inválido.");
    await logChanges(db, "user", id, {}, { sessions: "revoked" }, actorId, "sessions_revoked");
  });
}
