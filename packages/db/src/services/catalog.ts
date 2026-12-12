/** Porte de Green_settings e dos modelos de operadoras, planos, status e origens (R108–R119). */
import { asciiKey, normalizeOperator, normalizePlan, toInt } from "@green/domain";
import type { Db } from "../db";
import { BusinessError, isUniqueViolation, notFound } from "../errors";

export const listOperators = (db: Db) => db.query("select * from green.operators where not deleted order by id desc");
export const listSources = (db: Db) => db.query("select * from green.sources where not deleted order by id desc");
export const listStatuses = (db: Db) => db.query("select * from green.lead_statuses where not deleted order by sort, id");
export const listPlans = (db: Db) =>
  db.query(
    `select p.*, o.name as operator_name from green.plans p left join green.operators o on o.id=p.operator_id
      where not p.deleted order by green.fold(o.name) nulls first, green.fold(p.name), p.id`,
  );

async function saveRecord(db: Db, table: string, id: number, data: Record<string, unknown>, duplicate: string): Promise<number> {
  try {
    if (!id) return await db.insert(table, data);
    if (!(await db.update(table, id, data))) throw notFound();
    return id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new BusinessError(duplicate, 409);
    throw error;
  }
}

const status = (value: unknown) => (value === "Inativo" ? "Inativo" : "Ativo");

export function saveOperator(db: Db, input: Record<string, unknown>) {
  const raw = String(input.name ?? "").trim();
  if (!raw) throw new BusinessError("Informe o nome.");
  const name = normalizeOperator(raw);
  return saveRecord(db, "operators", toInt(input.id), {
    name, normalized_name: asciiKey(name), aliases: String(input.aliases ?? ""), status: status(input.status), deleted: false,
  }, "Já existe uma operadora com este nome.");
}

export async function savePlan(db: Db, input: Record<string, unknown>) {
  const raw = String(input.name ?? "").trim();
  if (!raw) throw new BusinessError("Informe o nome.");
  const id = toInt(input.id);
  const name = normalizePlan(raw);
  const data: Record<string, unknown> = { name, normalized_name: asciiKey(name), status: status(input.status), deleted: false };
  // D-004: o PHP não enviava operator_id (e enviava a coluna inexistente plan_name), então não salvava.
  const operatorId = toInt(input.operator_id);
  if (operatorId) {
    if (!(await db.one("select 1 from green.operators where id=$1 and not deleted", [operatorId]))) throw new BusinessError("Operadora inválida.");
    data.operator_id = operatorId;
  } else if (!id) {
    throw new BusinessError("Selecione a operadora do plano.");
  }
  return saveRecord(db, "plans", id, data, "Este plano já existe para a operadora.");
}

export function saveStatus(db: Db, input: Record<string, unknown>) {
  const title = String(input.title ?? "").trim();
  if (!title) throw new BusinessError("Informe o título.");
  const flag = (v: unknown) => v === true || toInt(v) === 1;
  return saveRecord(db, "lead_statuses", toInt(input.id), {
    title, sort: toInt(input.sort), is_final: flag(input.is_final), is_won: flag(input.is_won), is_lost: flag(input.is_lost), deleted: false,
  }, "Já existe um status com este título.");
}

export async function statusIdByTitle(db: Db, title: string): Promise<number | null> {
  return (await db.one("select id from green.lead_statuses where not deleted and green.fold(title)=green.fold($1) limit 1", [title]))?.id ?? null;
}

/** find_or_create de operadoras (importação e Meta). */
export async function findOrCreateOperator(db: Db, name: string): Promise<number> {
  const normalized = asciiKey(normalizeOperator(name));
  const find = () => db.one("select id from green.operators where normalized_name=$1 and not deleted limit 1", [normalized]);
  const existing = await find();
  if (existing) return existing.id;
  // Registro excluído com o mesmo nome é reativado (a chave única o mantém ocupado).
  const row = await db.one(
    `insert into green.operators (name, normalized_name) values ($1,$2)
     on conflict (green.fold(normalized_name)) do update set deleted=false returning id`,
    [normalizeOperator(name), normalized],
  );
  return row!.id;
}

export async function findOrCreatePlan(db: Db, name: string, operatorId: number): Promise<number> {
  const planName = normalizePlan(name);
  const normalized = asciiKey(planName);
  if (!planName || !operatorId) return 0;
  const row = await db.one(
    `insert into green.plans (operator_id, name, normalized_name, status) values ($1,$2,$3,'Ativo')
     on conflict (operator_id, green.fold(normalized_name)) do update set deleted=false returning id`,
    [operatorId, planName, normalized],
  );
  return row!.id;
}
