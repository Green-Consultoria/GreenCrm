/**
 * Porte de Green_passwords e Green_password_vault_model (R090–R096).
 * Acesso "da equipe": todos com a permissão do cofre. Acesso "privado": só o responsável e as pessoas
 * que ele autorizar; administrador não entra por ser administrador. Para os demais o registro não existe.
 */
import { text, toInt } from "@green/domain";
import { Where, type Database, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { VaultCipher } from "../vault-cipher";
import { audit } from "./audit";
import type { Input } from "./leads";

export interface VaultActor {
  id: number;
  isAdmin: boolean;
}

const visibleTo = (param: string) =>
  `(v.visibility_scope='team' or v.owner_user_id=${param} or exists (select 1 from green.password_vault_access g where g.vault_id=v.id and g.profile_id=${param}))`;

// A coluna cifrada nunca sai nas consultas de tela: só o indicador de que existe.
const COLUMNS = `v.id, v.title, v.category, v.system_url, v.login_username, v.notes, v.owner_user_id, v.visibility_scope, v.updated_at, v.last_rotated_at,
  coalesce(v.encrypted_password,'') <> '' as has_password, nullif(trim(u.first_name || ' ' || u.last_name), '') as owner_name`;
const FROM = "from green.password_vault v left join green.profiles u on u.id=v.owner_user_id and not u.deleted";

/** Quem pode mudar responsável, visibilidade e autorizados. */
const canShare = (item: Row, actor: VaultActor) => item.owner_user_id === actor.id || (item.visibility_scope === "team" && actor.isAdmin);

export async function listPasswords(db: Db, actor: VaultActor, filters: Input = {}) {
  const w = new Where();
  const me = w.param(actor.id);
  w.add(visibleTo(me));
  const id = toInt(filters.id);
  if (id) w.add(`v.id=${w.param(id)}`);
  const category = String(filters.category ?? "");
  if (category) w.add(`v.category=${w.param(category)}`);
  const owner = toInt(filters.owner_user_id);
  if (owner) w.add(`v.owner_user_id=${w.param(owner)}`);
  const search = String(filters.search ?? "");
  if (search) {
    const p = w.param(search);
    w.add(["v.title", "v.system_url", "v.login_username", "v.category"].map((c) => `green.contains(${c},${p})`).join(" or "));
  }
  const rows = await db.query(`select ${COLUMNS} ${FROM} where not v.deleted${w.and()} order by green.fold(v.title), v.id desc`, w.params);
  return rows.map((r) => ({ ...r, can_share: canShare(r, actor), can_delete: r.visibility_scope === "team" || r.owner_user_id === actor.id }) as Row);
}

export async function getPassword(db: Db, actor: VaultActor, id: number): Promise<Row | null> {
  const item = id > 0 ? (await listPasswords(db, actor, { id }))[0] : undefined;
  if (!item) return null;
  if (!item.can_share) return item;
  const grants = await db.query("select profile_id from green.password_vault_access where vault_id=$1 order by profile_id", [id]);
  return { ...item, authorized_ids: grants.map((g) => g.profile_id as number) };
}

export const categories = async (db: Db, actor: VaultActor): Promise<string[]> =>
  (await db.query(`select distinct v.category from green.password_vault v where not v.deleted and coalesce(v.category,'')<>'' and ${visibleTo("$1")} order by v.category`, [actor.id]))
    .map((r) => r.category as string);

/** O registro, travado, somente se a pessoa puder vê-lo. */
const locked = (db: Db, actor: VaultActor, id: number) =>
  id > 0 ? db.one(`select v.* from green.password_vault v where v.id=$1 and not v.deleted and ${visibleTo("$2")} for update of v`, [id, actor.id]) : Promise.resolve(null);

const isMember = async (db: Db, id: number) =>
  !!(await db.one("select 1 from green.profiles where id=$1 and user_type='staff' and status='active' and not deleted", [id]));

export async function savePassword(database: Database, cipher: VaultCipher | null, input: Input, actor: VaultActor): Promise<number> {
  const title = String(input.title ?? "").trim();
  if (!title) throw new BusinessError("Informe o nome do acesso.");
  const id = toInt(input.id);
  const plain = String(input.password ?? "");
  if (plain && !cipher) throw new BusinessError("Falha ao criptografar a senha. Verifique a configuração de criptografia do cofre.");

  return database.tx(async (db) => {
    const old = id ? await locked(db, actor, id) : null;
    if (id && !old) throw notFound("Acesso não encontrado.");

    // O que não for enviado fica como está: nunca vira "da equipe" nem muda de dono por omissão.
    const owner = toInt(input.owner_user_id) || (old ? (old.owner_user_id as number | null) : actor.id);
    const scope = input.visibility_scope === "private" || input.visibility_scope === "team" ? input.visibility_scope : (old?.visibility_scope ?? "team");
    const current = old ? (await db.query("select profile_id from green.password_vault_access where vault_id=$1", [id])).map((g) => g.profile_id as number) : [];
    const wanted = Array.isArray(input.authorized_ids)
      ? [...new Set(input.authorized_ids.map(toInt).filter((n) => n > 0 && n !== owner))].sort((a, b) => a - b)
      : null;
    const sharingChanged = !!old && (owner !== old.owner_user_id || scope !== old.visibility_scope || (!!wanted && wanted.join() !== current.sort((a, b) => a - b).join()));
    if (sharingChanged && !canShare(old!, actor)) {
      throw new BusinessError("Somente o responsável pode mudar o responsável, a visibilidade ou quem tem acesso.", 403);
    }
    if (owner && owner !== old?.owner_user_id && !(await isMember(db, owner))) throw new BusinessError("Responsável inválido.");

    const data: Row = {
      title,
      category: text(input.category),
      system_url: text(input.system_url),
      login_username: text(input.login_username),
      notes: text(input.notes),
      owner_user_id: owner,
      visibility_scope: scope,
      updated_by: actor.id,
    };
    const vaultId = id || (await db.insert("password_vault", { ...data, created_by: actor.id }));
    // Em branco mantém a senha atual. A cifra usa o ID, por isso vem depois da inclusão.
    const secret = plain ? { encrypted_password: cipher!.encrypt(plain, vaultId), last_rotated_at: new Date().toISOString() } : {};
    if (id || plain) await db.update("password_vault", vaultId, { ...data, ...secret });

    if (wanted) {
      for (const person of wanted) if (!current.includes(person) && !(await isMember(db, person))) throw new BusinessError("Pessoa autorizada inválida.");
      await db.exec("delete from green.password_vault_access where vault_id=$1 and not (profile_id = any($2::int[]))", [vaultId, wanted]);
      for (const person of wanted) {
        await db.exec("insert into green.password_vault_access (vault_id, profile_id, granted_by) values ($1,$2,$3) on conflict do nothing", [vaultId, person, actor.id]);
      }
    }
    await audit(db, "password_vault", vaultId, id ? "updated" : "created", null,
      { title, visibility: scope, owner_user_id: owner, ...(wanted ? { authorized_ids: wanted } : {}) }, actor.id);
    return vaultId;
  });
}

export async function revealPassword(db: Db, cipher: VaultCipher | null, actor: VaultActor, id: number): Promise<string> {
  const item = id > 0
    ? await db.one(`select v.id, v.title, v.encrypted_password from green.password_vault v where v.id=$1 and not v.deleted and ${visibleTo("$2")}`, [id, actor.id])
    : null;
  if (!item) throw notFound("Acesso não encontrado.");
  const plain = item.encrypted_password ? (cipher?.decrypt(item.encrypted_password, item.id) ?? null) : "";
  if (plain === null) throw new BusinessError("Não foi possível descriptografar a senha.", 422);
  await audit(db, "password_vault", id, "reveal", null, { title: item.title }, actor.id);
  return plain;
}

export async function logCopy(db: Db, actor: VaultActor, id: number): Promise<void> {
  if (!(await getPassword(db, actor, id))) throw notFound("Acesso não encontrado.");
  await audit(db, "password_vault", id, "copy", null, null, actor.id);
}

export async function deletePassword(database: Database, actor: VaultActor, id: number): Promise<void> {
  await database.tx(async (db) => {
    const item = await locked(db, actor, id);
    if (!item) throw new BusinessError("Acesso inválido.");
    if (item.visibility_scope === "private" && item.owner_user_id !== actor.id) throw new BusinessError("Somente o responsável exclui um acesso privado.", 403);
    await db.update("password_vault", id, { deleted: true, updated_by: actor.id });
    await audit(db, "password_vault", id, "deleted", null, null, actor.id);
  });
}

/** Recifra com a chave mais nova. Só devolve contagens. */
export async function rotateVault(database: Database, cipher: VaultCipher) {
  return database.tx(async (db) => {
    const rows = await db.query("select id, encrypted_password from green.password_vault where coalesce(encrypted_password,'')<>'' order by id for update");
    const result = { total: rows.length, rotated: 0, current: 0, unreadable: 0 };
    for (const row of rows) {
      if (cipher.version(row.encrypted_password) === cipher.current) {
        result.current++;
        continue;
      }
      const plain = cipher.decrypt(row.encrypted_password, row.id);
      // Sem a chave correta o valor cifrado é preservado como está.
      if (plain === null) {
        result.unreadable++;
        continue;
      }
      await db.update("password_vault", row.id, { encrypted_password: cipher.encrypt(plain, row.id) });
      result.rotated++;
    }
    return result;
  });
}
