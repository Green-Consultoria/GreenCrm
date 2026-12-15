/** Porte de Green_settings e dos modelos de operadoras, planos, status e origens (R108–R119). */
import { asciiKey, normalizeOperator, normalizePlan, parseDate, toInt } from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError, isUniqueViolation, notFound } from "../errors";
import { audit, logChanges } from "./audit";

/** G27: só o que está ativo e dentro da vigência é oferecido em escolhas novas; o resto continua no histórico. */
const current = (a: string) =>
  `${a}.status='Ativo' and (${a}.valid_from is null or ${a}.valid_from <= current_date) and (${a}.valid_until is null or ${a}.valid_until >= current_date)`;

export const listOperators = (db: Db) =>
  db.query(`select o.*, (${current("o")}) as suggested from green.operators o where not o.deleted order by o.id desc`);
export const listSources = (db: Db) => db.query("select * from green.sources where not deleted order by id desc");
export const listStatuses = (db: Db) => db.query("select * from green.lead_statuses where not deleted order by sort, id");
export const listPlans = (db: Db) =>
  db.query(
    `select p.*, o.name as operator_name, (${current("p")} and coalesce(${current("o")}, true)) as suggested
       from green.plans p left join green.operators o on o.id=p.operator_id
      where not p.deleted order by green.fold(o.name) nulls first, green.fold(p.name), p.id`,
  );

/** Onde cada cadastro aparece: o que depende dele antes de inativar. */
const USES = {
  operators: [["plans", "operator_id", "plano", "planos"], ["sales", "operator_id", "venda", "vendas"], ["quote_options", "operator_id", "opção de cotação", "opções de cotação"],
    ["leads", "current_operator_id", "oportunidade", "oportunidades"], ["commission_rules", "operator_id", "regra de comissão", "regras de comissão"]],
  plans: [["sales", "plan_id", "venda", "vendas"], ["quote_options", "plan_id", "opção de cotação", "opções de cotação"], ["commission_rules", "plan_id", "regra de comissão", "regras de comissão"]],
  lead_statuses: [["leads", "status_id", "oportunidade", "oportunidades"]],
} as const;

export async function withUses(db: Db, kind: keyof typeof USES, rows: Row[]): Promise<Row[]> {
  const counts = await Promise.all(USES[kind].map(async ([table, column]) => {
    const found = await db.query<{ id: number; total: number }>(`select ${column} as id, count(*)::int as total from green.${table} where ${column} is not null and not deleted group by ${column}`);
    return new Map(found.map((r) => [r.id, r.total]));
  }));
  return rows.map((row) => ({
    ...row,
    uses: USES[kind].flatMap(([, , one, many], i) => {
      const total = counts[i]!.get(row.id) ?? 0;
      return total ? [`${total} ${total === 1 ? one : many}`] : [];
    }).join(", "),
  }));
}

/** `who` registra a mudança (G41): operadora, plano e etapa definem o que a venda e a comissão aceitam. */
async function saveRecord(db: Db, table: string, id: number, data: Record<string, unknown>, duplicate: string, who?: { entity: string; userId: number }): Promise<number> {
  const { normalized_name: _key, deleted: _deleted, ...shown } = data;
  try {
    return await db.tx(async (tx) => {
      if (!id) {
        const created = await tx.insert(table, data);
        if (who) await audit(tx, who.entity, created, `${who.entity}_created`, null, shown, who.userId);
        return created;
      }
      const old = who ? await tx.one(`select * from green.${table} where id=$1`, [id]) : null;
      if (!(await tx.update(table, id, data))) throw notFound();
      if (who) await logChanges(tx, who.entity, id, old ?? {}, shown, who.userId, `${who.entity}_updated`);
      return id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new BusinessError(duplicate, 409);
    throw error;
  }
}

const status = (value: unknown) => (value === "Inativo" ? "Inativo" : "Ativo");

/** Só mexe na vigência quando o pedido traz o campo: a importação e telas antigas não a apagam. */
function validity(input: Record<string, unknown>): Record<string, string | null> {
  const data: Record<string, string | null> = {};
  for (const field of ["valid_from", "valid_until"] as const) {
    if (!(field in input)) continue;
    const raw = String(input[field] ?? "").trim();
    const day = raw ? parseDate(raw) : null;
    if (raw && !day) throw new BusinessError("Data de vigência inválida.");
    data[field] = day;
  }
  if (data.valid_from && data.valid_until && data.valid_until < data.valid_from) throw new BusinessError("O fim da vigência não pode ser anterior ao começo.");
  return data;
}

export function saveOperator(db: Db, input: Record<string, unknown>, userId: number) {
  const raw = String(input.name ?? "").trim();
  if (!raw) throw new BusinessError("Informe o nome.");
  const name = normalizeOperator(raw);
  return saveRecord(db, "operators", toInt(input.id), {
    name, normalized_name: asciiKey(name), aliases: String(input.aliases ?? ""), status: status(input.status), deleted: false, ...validity(input),
  }, "Já existe uma operadora com este nome.", { entity: "operator", userId });
}

export async function savePlan(db: Db, input: Record<string, unknown>, userId: number) {
  const raw = String(input.name ?? "").trim();
  if (!raw) throw new BusinessError("Informe o nome.");
  const id = toInt(input.id);
  const name = normalizePlan(raw);
  const data: Record<string, unknown> = { name, normalized_name: asciiKey(name), status: status(input.status), deleted: false, ...validity(input) };
  // D-004: o PHP não enviava operator_id (e enviava a coluna inexistente plan_name), então não salvava.
  const operatorId = toInt(input.operator_id);
  if (operatorId) {
    if (!(await db.one("select 1 from green.operators where id=$1 and not deleted", [operatorId]))) throw new BusinessError("Operadora inválida.");
    data.operator_id = operatorId;
  } else if (!id) {
    throw new BusinessError("Selecione a operadora do plano.");
  }
  return saveRecord(db, "plans", id, data, "Este plano já existe para a operadora.", { entity: "plan", userId });
}

/** Etapas que o próprio sistema procura pelo nome: entrada, venda e perda. */
const SYSTEM_STAGES = ["NOVO", "VENDIDO", "PERDIDO"];

export function saveStatus(database: Db, input: Record<string, unknown>, userId: number): Promise<{ id: number; moved: number }> {
  const title = String(input.title ?? "").trim();
  if (!title) throw new BusinessError("Informe o título.");
  const flag = (v: unknown) => v === true || toInt(v) === 1;
  const id = toInt(input.id);
  return database.tx(async (db) => {
    const old = id ? await db.one("select * from green.lead_statuses where id=$1 and not deleted for update", [id]) : null;
    if (id && !old) throw notFound();
    // Sem o campo, a etapa continua como estava.
    const active = input.active === undefined ? (old?.active ?? true) : flag(input.active);
    const moved = old?.active && !active ? await emptyStage(db, old, toInt(input.destination_id), userId) : 0;
    const saved = await saveRecord(db, "lead_statuses", id, {
      title, sort: toInt(input.sort), is_final: flag(input.is_final), is_won: flag(input.is_won), is_lost: flag(input.is_lost), active, deleted: false,
    }, "Já existe um status com este título.", { entity: "lead_status", userId });
    return { id: saved, moved };
  });
}

/** Inativar uma etapa em uso exige destino: as oportunidades mudam com histórico, sem passar por venda ou perda. */
async function emptyStage(db: Db, stage: Row, destinationId: number, userId: number): Promise<number> {
  if (SYSTEM_STAGES.includes(asciiKey(stage.title)) || stage.is_won || stage.is_lost) {
    throw new BusinessError(`A etapa ${stage.title} é usada pelo sistema e não pode ser inativada.`, 409);
  }
  const inUse = (await db.one("select count(*)::int as total from green.leads where status_id=$1 and not deleted", [stage.id]))!.total as number;
  if (!inUse) return 0;
  if (!destinationId) {
    throw new BusinessError(`Há ${inUse} oportunidade(s) nesta etapa: escolha para onde levá-las.`, 422, { require_destination: true, in_use: inUse });
  }
  const to = await db.one("select * from green.lead_statuses where id=$1 and id<>$2 and active and not deleted", [destinationId, stage.id]);
  if (!to || to.is_won || to.is_lost || ["VENDIDO", "PERDIDO"].includes(asciiKey(to.title))) {
    throw new BusinessError("Escolha como destino uma etapa ativa que não seja de venda nem de perda.");
  }
  await db.exec(
    `with moved as (update green.leads set status_id=$2, status_changed_at=now(), updated_by=$3 where status_id=$1 and not deleted returning id)
     insert into green.interactions (lead_id, interaction_type, subject, description, created_by)
     select id, 'system', 'Status alterado', $4, $3 from moved`,
    [stage.id, to.id, userId, `Status alterado de ${stage.title} para ${to.title}. A etapa anterior foi inativada.`],
  );
  await audit(db, "lead_status", stage.id, "stage_inactivated", { title: stage.title }, { destination_id: to.id, moved: inUse }, userId);
  return inUse;
}

export async function statusIdByTitle(db: Db, title: string): Promise<number | null> {
  return (await db.one("select id from green.lead_statuses where not deleted and active and green.fold(title)=green.fold($1) limit 1", [title]))?.id ?? null;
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
