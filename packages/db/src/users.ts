import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { effectivePermissions, materializePermissions, type Actor } from "@green/domain";
import type { Db } from "./db";

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await scrypt(password, salt, 64)).toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

export interface SessionUser extends Actor {
  firstName: string;
  lastName: string;
  email: string;
  name: string;
}

export interface TokenIdentity {
  provider: "supabase" | "local";
  subject: string;
  issuedAt: number;
}

/**
 * Perfil ativo da equipe correspondente ao token, ou null (sem vínculo, inativo ou sessão revogada).
 * As permissões saem prontas: cargo (se houver e não removido) com as exceções da pessoa por cima.
 */
export async function findSessionUser(db: Db, identity: TokenIdentity): Promise<SessionUser | null> {
  const column = identity.provider === "supabase" ? "auth_user_id" : "id";
  if (identity.provider === "local" && !/^\d{1,9}$/.test(identity.subject)) return null;
  if (identity.provider === "supabase" && !/^[0-9a-f-]{36}$/i.test(identity.subject)) return null;
  const row = await db.one(
    `select p.id, p.first_name, p.last_name, p.email, p.user_type, p.is_admin, p.permissions, r.permissions as role_permissions,
            extract(epoch from p.sessions_revoked_at)::float8 as revoked
       from green.profiles p left join green.access_roles r on r.id=p.role_id and not r.deleted
      where p.${column}=$1 and p.status='active' and p.user_type='staff' and not p.deleted`,
    [identity.subject],
  );
  if (!row) return null;
  if (row.revoked !== null && identity.issuedAt <= row.revoked) return null;
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    name: `${row.first_name} ${row.last_name}`.trim(),
    email: row.email,
    userType: row.user_type,
    isAdmin: row.is_admin,
    permissions: effectivePermissions(row.role_permissions, row.permissions),
  };
}

export interface NewUser {
  email: string;
  firstName: string;
  lastName?: string;
  isAdmin?: boolean;
  authUserId?: string | null;
  password?: string;
  /** Sem cargo, a lista materializa todas as flags. Com cargo, são só as exceções. */
  permissions?: string[] | Record<string, unknown>;
  roleId?: number;
  status?: "active" | "inactive";
}

export async function createUser(db: Db, user: NewUser): Promise<number> {
  return db.tx(async (tx) => {
    const exceptions = Array.isArray(user.permissions) ? Object.fromEntries(user.permissions.map((k) => [k, "1"])) : (user.permissions ?? {});
    const permissions = user.roleId ? exceptions : Array.isArray(user.permissions) || !user.permissions ? materializePermissions(user.permissions ?? []) : user.permissions;
    const id = await tx.insert("profiles", {
      email: user.email.trim().toLowerCase(),
      first_name: user.firstName,
      last_name: user.lastName ?? "",
      is_admin: user.isAdmin ?? false,
      auth_user_id: user.authUserId ?? null,
      permissions: JSON.stringify(permissions),
      role_id: user.roleId ?? null,
      status: user.status ?? "active",
    });
    if (user.password) await tx.query("insert into green.local_credentials (profile_id, password_hash) values ($1,$2)", [id, await hashPassword(user.password)]);
    return id;
  });
}

export async function listMembers(db: Db): Promise<{ id: number; name: string }[]> {
  return db.query(
    `select id, trim(first_name || ' ' || last_name) as name from green.profiles
      where status='active' and user_type='staff' and not deleted order by first_name, last_name, id`,
  );
}

export async function getSetting(db: Db, name: string): Promise<string> {
  return (await db.one("select setting_value from green.settings where setting_name=$1", [name]))?.setting_value ?? "";
}

export async function saveSetting(db: Db, name: string, value: string): Promise<void> {
  await db.query(
    `insert into green.settings (setting_name, setting_value, updated_at) values ($1,$2,now())
     on conflict (setting_name) do update set setting_value=excluded.setting_value, updated_at=now()`,
    [name, value],
  );
}
