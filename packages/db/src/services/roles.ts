/** Cargos: o conjunto de permissões de partida de quem os ocupa. Vêm dos papéis do legado ou são criados aqui. */
import { ALL_PERMISSION_KEYS, knownScopes, materializePermissions, toInt } from "@green/domain";
import type { Db } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit, logChanges } from "./audit";

export const listRoles = (db: Db) =>
  db.query(
    `select r.id, r.name, r.permissions, r.scopes, r.scopes_inherited, r.legacy_role_id,
            (select count(*) from green.profiles p where p.role_id=r.id and not p.deleted)::int as users
       from green.access_roles r where not r.deleted order by green.fold(r.name), r.id`,
  );

const sorted = (p: Record<string, unknown> | null) => JSON.stringify(Object.fromEntries(Object.entries(p ?? {}).sort()));

export async function saveRole(database: Db, input: Record<string, unknown>, actorId: number): Promise<number> {
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const old = id ? await db.one("select name, permissions, scopes, scopes_inherited from green.access_roles where id=$1 and not deleted for update", [id]) : null;
    if (id && !old) throw notFound("Cargo inválido.");
    const name = String(input.name ?? "").trim();
    if (!name) throw new BusinessError("Informe o nome do cargo.");
    if (await db.one("select 1 from green.access_roles where green.fold(name)=green.fold($1) and id<>$2 and not deleted", [name, id])) throw new BusinessError("Já existe um cargo com este nome.");
    if (!Array.isArray(input.permissions)) throw new BusinessError("Informe as permissões do cargo.");

    const granted = input.permissions.map(String).filter((k) => (ALL_PERMISSION_KEYS as string[]).includes(k));
    const informed = !!input.scopes && typeof input.scopes === "object";
    const scopes = sorted(knownScopes(informed ? input.scopes : old?.scopes));
    const data = { name, permissions: sorted(materializePermissions(granted)), scopes, scopes_inherited: informed ? false : (old?.scopes_inherited ?? false), updated_by: actorId };
    const saveId = id || (await db.insert("access_roles", { ...data, created_by: actorId }));
    if (id) await db.update("access_roles", id, data);
    await logChanges(db, "role", saveId, old ? { name: old.name, permissions: sorted(old.permissions), scopes: sorted(old.scopes) } : {}, { name, permissions: data.permissions, scopes }, actorId, id ? "role_updated" : "role_created");
    return saveId;
  });
}

/** Cargo em uso não sai: sem ele, flags não configuradas passariam a valer como liberadas. */
export async function deleteRole(database: Db, id: number, actorId: number) {
  return database.tx(async (db) => {
    const role = await db.one("select name from green.access_roles where id=$1 and not deleted for update", [id]);
    if (!role) throw notFound("Cargo inválido.");
    if (await db.one("select 1 from green.profiles where role_id=$1 and not deleted limit 1", [id])) throw new BusinessError("Este cargo está em uso. Troque o cargo das pessoas antes de removê-lo.");
    await db.update("access_roles", id, { deleted: true, updated_by: actorId });
    await audit(db, "role", id, "role_deleted", { name: role.name }, null, actorId);
  });
}
