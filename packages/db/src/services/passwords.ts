/** Porte de Green_passwords e Green_password_vault_model (R090–R096). */
import { text, toInt } from "@green/domain";
import { Where, type Database, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { VaultCipher } from "../vault-cipher";
import { audit } from "./audit";
import type { Input } from "./leads";

// A coluna cifrada nunca sai nas consultas de tela: só o indicador de que existe.
const COLUMNS = `v.id, v.title, v.category, v.system_url, v.login_username, v.notes, v.owner_user_id, v.visibility_scope, v.updated_at, v.last_rotated_at,
  coalesce(v.encrypted_password,'') <> '' as has_password, nullif(trim(u.first_name || ' ' || u.last_name), '') as owner_name`;
const FROM = "from green.password_vault v left join green.profiles u on u.id=v.owner_user_id and not u.deleted";

export function listPasswords(db: Db, filters: Input = {}) {
  const w = new Where();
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
  return db.query(`select ${COLUMNS} ${FROM} where not v.deleted${w.and()} order by green.fold(v.title), v.id desc`, w.params);
}

export const getPassword = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listPasswords(db, { id }))[0] ?? null) : null);

export const categories = async (db: Db): Promise<string[]> =>
  (await db.query("select distinct category from green.password_vault where not deleted and coalesce(category,'')<>'' order by category")).map((r) => r.category as string);

export async function savePassword(database: Database, cipher: VaultCipher | null, input: Input, userId: number): Promise<number> {
  const title = String(input.title ?? "").trim();
  if (!title) throw new BusinessError("Informe o nome do acesso.");
  const id = toInt(input.id);
  const plain = String(input.password ?? "");
  if (plain && !cipher) throw new BusinessError("Falha ao criptografar a senha. Verifique a configuração de criptografia do cofre.");

  return database.tx(async (db) => {
    if (id && !(await getPassword(db, id))) throw notFound("Acesso não encontrado.");
    const data: Row = {
      title,
      category: text(input.category),
      system_url: text(input.system_url),
      login_username: text(input.login_username),
      notes: text(input.notes),
      owner_user_id: toInt(input.owner_user_id) || userId,
      visibility_scope: input.visibility_scope === "private" ? "private" : "team",
      updated_by: userId,
    };
    const vaultId = id || (await db.insert("password_vault", { ...data, created_by: userId }));
    // Em branco mantém a senha atual. A cifra usa o ID, por isso vem depois da inclusão.
    const secret = plain ? { encrypted_password: cipher!.encrypt(plain, vaultId), last_rotated_at: new Date().toISOString() } : {};
    if (id || plain) await db.update("password_vault", vaultId, { ...data, ...secret });
    await audit(db, "password_vault", vaultId, id ? "updated" : "created", null, { title }, userId);
    return vaultId;
  });
}

export async function revealPassword(db: Db, cipher: VaultCipher | null, id: number, userId: number): Promise<string> {
  const item = id > 0 ? await db.one("select id, title, encrypted_password from green.password_vault where id=$1 and not deleted", [id]) : null;
  if (!item) throw notFound("Acesso não encontrado.");
  const plain = item.encrypted_password ? (cipher?.decrypt(item.encrypted_password, item.id) ?? null) : "";
  if (plain === null) throw new BusinessError("Não foi possível descriptografar a senha.", 422);
  await audit(db, "password_vault", id, "reveal", null, { title: item.title }, userId);
  return plain;
}

export async function logCopy(db: Db, id: number, userId: number): Promise<void> {
  if (id > 0) await audit(db, "password_vault", id, "copy", null, null, userId);
}

export async function deletePassword(db: Db, id: number, userId: number): Promise<void> {
  if (!id || !(await db.exec("update green.password_vault set deleted=true, updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw new BusinessError("Acesso inválido.");
  }
  await audit(db, "password_vault", id, "deleted", null, null, userId);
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
