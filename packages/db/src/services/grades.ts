/** Porte de Green_commission_grades e dos modelos de grade, versão, regra e parcelas-modelo (R067–R083). */
import { Decimal } from "decimal.js";
import { parseDate, parseMoney, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit } from "./audit";

type Input = Record<string, unknown>;

const gradeStatus = (v: unknown) => (v === "Inativa" ? "Inativa" : "Ativa");
const ruleStatus = (v: unknown) => (v === "Inativo" ? "Inativo" : "Ativo");

// ---- Grades ----

export function listGrades(db: Db, filters: Input = {}) {
  const w = new Where();
  const id = toInt(filters.id);
  if (id) w.add(`g.id=${w.param(id)}`);
  const status = text(filters.status);
  if (status) w.add(`g.status=${w.param(status)}`);
  return db.query(
    `select g.*, (select count(*) from green.commission_grade_versions v where v.grade_id=g.id and not v.deleted) as versions_count
       from green.commission_grades g where not g.deleted${w.and()} order by green.fold(g.name), g.id desc`,
    w.params,
  );
}

export const getGrade = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listGrades(db, { id }))[0] ?? null) : null);

/** get_dropdown: somente grades ativas, com o parceiro entre parênteses. */
export async function gradeOptions(db: Db) {
  const rows = await listGrades(db, { status: "Ativa" });
  return rows.map((g) => ({ id: g.id as number, label: g.partner_name ? `${g.name} (${g.partner_name})` : (g.name as string) }));
}

export async function saveGrade(database: Db, input: Input, userId: number): Promise<number> {
  const name = String(input.name ?? "").trim();
  if (!name) throw new BusinessError("Informe o nome.");
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const old = id ? await getGrade(db, id) : null;
    if (id && !old) throw notFound("Grade inválida.");
    const data: Row = {
      name,
      partner_name: text(input.partner_name),
      description: text(input.description),
      status: gradeStatus(input.status),
      updated_by: userId,
      deleted: false,
    };
    const saveId = id || (await db.insert("commission_grades", { ...data, created_by: userId }));
    if (id) await db.update("commission_grades", id, data);
    await audit(db, "commission_grade", saveId, id ? "grade_updated" : "grade_created", old, data, userId);
    return saveId;
  });
}

export async function inactivateGrade(db: Db, id: number, userId: number): Promise<void> {
  if (!(await db.exec("update green.commission_grades set status='Inativa', updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw notFound("Grade inválida.");
  }
  await audit(db, "commission_grade", id, "grade_inactivated", null, null, userId);
}

// ---- Versões ----

export function listVersions(db: Db, filters: Input = {}) {
  const w = new Where();
  for (const [field, column] of [["id", "v.id"], ["grade_id", "v.grade_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  const status = text(filters.status);
  if (status) w.add(`v.status=${w.param(status)}`);
  return db.query(
    `select v.*, g.name as grade_name, g.partner_name,
            (select count(*) from green.commission_rules r where r.grade_version_id=v.id and not r.deleted) as rules_count,
            (select count(*) from green.sales s where s.commission_grade_version_id=v.id and not s.deleted) as sales_count
       from green.commission_grade_versions v
       join green.commission_grades g on g.id=v.grade_id
      where not v.deleted${w.and()} order by v.valid_from desc nulls last, v.id desc`,
    w.params,
  );
}

export const getVersion = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listVersions(db, { id }))[0] ?? null) : null);

export async function saveVersion(database: Db, input: Input, userId: number): Promise<number> {
  const gradeId = toInt(input.grade_id);
  const versionName = String(input.version_name ?? "").trim();
  if (!gradeId || !versionName) throw new BusinessError("Informe a grade e o nome da versão.");
  return database.tx(async (db) => {
    if (!(await getGrade(db, gradeId))) throw new BusinessError("Grade inválida.");
    const id = toInt(input.id);
    const old = id ? await getVersion(db, id) : null;
    if (id && !old) throw notFound("Versão inválida.");
    const data: Row = {
      grade_id: gradeId,
      version_name: versionName,
      valid_from: parseDate(input.valid_from),
      valid_until: parseDate(input.valid_until),
      status: gradeStatus(input.status),
      notes: text(input.notes),
      source_file_name: text(input.source_file_name),
      updated_by: userId,
      deleted: false,
    };
    if (data.valid_from && data.valid_until && data.valid_until < data.valid_from) {
      throw new BusinessError("A data final da vigência não pode ser anterior à inicial.");
    }
    const saveId = id || (await db.insert("commission_grade_versions", { ...data, created_by: userId }));
    if (id) await db.update("commission_grade_versions", id, data);
    await audit(db, "commission_grade_version", saveId, id ? "version_updated" : "version_created", old, data, userId);
    return saveId;
  });
}

/** Copia cabeçalho, regras e parcelas-modelo. */
export async function duplicateVersion(database: Db, id: number, newName: unknown, userId: number): Promise<number> {
  return database.tx(async (db) => {
    const version = await getVersion(db, id);
    if (!version) throw notFound("Versão inválida.");
    const newId = await db.insert("commission_grade_versions", {
      grade_id: version.grade_id,
      version_name: String(newName ?? "").trim() || `${version.version_name} (cópia)`,
      valid_from: version.valid_from,
      valid_until: version.valid_until,
      status: "Ativa",
      notes: version.notes,
      source_file_name: version.source_file_name,
      created_by: userId,
      updated_by: userId,
    });
    // Copia na ordem dos IDs: find_matching_rule desempata pelo menor ID.
    const rules = await db.query("select * from green.commission_rules where grade_version_id=$1 and not deleted order by id", [id]);
    for (const rule of rules) {
      const ruleId = await db.insert("commission_rules", {
        grade_id: rule.grade_id,
        grade_version_id: newId,
        operator_id: rule.operator_id,
        operator_name_text: rule.operator_name_text,
        plan_id: rule.plan_id,
        product_name: rule.product_name,
        product_type: rule.product_type,
        lives_range_text: rule.lives_range_text,
        total_multiplier: rule.total_multiplier,
        notes: rule.notes,
        status: rule.status,
        created_by: userId,
        updated_by: userId,
      });
      await db.exec(
        `insert into green.commission_rule_installments (rule_id, installment_no, installment_label, commission_rate, due_offset_months, notes)
         select $2, installment_no, installment_label, commission_rate, due_offset_months, notes
           from green.commission_rule_installments where rule_id=$1 and not deleted order by installment_no, id`,
        [rule.id, ruleId],
      );
    }
    await audit(db, "commission_grade_version", newId, "version_duplicated", { source_version_id: id }, null, userId);
    return newId;
  });
}

export async function inactivateVersion(db: Db, id: number, userId: number): Promise<void> {
  if (!(await db.exec("update green.commission_grade_versions set status='Inativa', updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw notFound("Versão inválida.");
  }
  await audit(db, "commission_grade_version", id, "version_inactivated", null, null, userId);
}

// ---- Regras e parcelas-modelo ----

export function listRules(db: Db, filters: Input = {}) {
  const w = new Where();
  for (const [field, column] of [["id", "r.id"], ["grade_version_id", "r.grade_version_id"], ["grade_id", "r.grade_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  return db.query(
    `select r.*, coalesce(o.name, r.operator_name_text) as operator_display_name, p.name as plan_registered_name, v.version_name,
            (select count(*) from green.commission_rule_installments i where i.rule_id=r.id and not i.deleted) as installments_count
       from green.commission_rules r
       left join green.operators o on o.id=r.operator_id
       left join green.plans p on p.id=r.plan_id
       left join green.commission_grade_versions v on v.id=r.grade_version_id
      where not r.deleted${w.and()}
      order by green.fold(coalesce(o.name, r.operator_name_text)) nulls first, green.fold(r.product_name) nulls first, r.id`,
    w.params,
  );
}

export const getRule = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listRules(db, { id }))[0] ?? null) : null);

export const ruleInstallments = (db: Db, ruleId: number) =>
  db.query("select * from green.commission_rule_installments where rule_id=$1 and not deleted order by installment_no, id", [ruleId]);

/** _rule_installments_from_request: linhas sem percentual são ignoradas. */
function parseInstallments(value: unknown) {
  const rows = Array.isArray(value) ? (value as Input[]) : [];
  const result: Row[] = [];
  rows.forEach((row, index) => {
    const rate = parseMoney(row?.commission_rate);
    if (rate === null) return;
    result.push({
      installment_no: toInt(row.installment_no ?? index + 1),
      installment_label: text(row.installment_label),
      commission_rate: rate,
      due_offset_months: toInt(row.due_offset_months ?? index),
      notes: text(row.notes),
    });
  });
  return result;
}

export async function saveRule(database: Db, input: Input, userId: number): Promise<number> {
  const versionId = toInt(input.grade_version_id);
  return database.tx(async (db) => {
    const version = await getVersion(db, versionId);
    if (!version) throw new BusinessError("Versão inválida.");
    const id = toInt(input.id);
    const old = id ? await getRule(db, id) : null;
    if (id && (!old || old.grade_version_id !== versionId)) throw notFound("Regra inválida.");

    const installments = parseInstallments(input.installments);
    let multiplier = parseMoney(input.total_multiplier);
    if (multiplier === null && installments.length) {
      multiplier = installments.reduce((sum, i) => sum.plus(i.commission_rate), new Decimal(0)).toFixed(4);
    }
    const data: Row = {
      grade_id: version.grade_id,
      grade_version_id: versionId,
      operator_id: toInt(input.operator_id) || null,
      operator_name_text: text(input.operator_name_text),
      plan_id: toInt(input.plan_id) || null,
      product_name: text(input.product_name),
      product_type: text(input.product_type),
      lives_range_text: text(input.lives_range_text),
      total_multiplier: multiplier,
      notes: text(input.notes),
      status: ruleStatus(input.status),
      updated_by: userId,
      deleted: false,
    };
    const saveId = id || (await db.insert("commission_rules", { ...data, created_by: userId }));
    if (id) await db.update("commission_rules", id, data);
    await db.exec("update green.commission_rule_installments set deleted=true where rule_id=$1 and not deleted", [saveId]);
    for (const row of installments) await db.insert("commission_rule_installments", { ...row, rule_id: saveId });
    await audit(db, "commission_rule", saveId, id ? "rule_updated" : "rule_created", old, { ...data, installments }, userId);
    return saveId;
  });
}

export async function deleteRule(db: Db, id: number, userId: number): Promise<void> {
  if (!(await db.exec("update green.commission_rules set status='Inativo', deleted=true, updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw notFound("Regra inválida.");
  }
  await audit(db, "commission_rule", id, "rule_deleted", null, null, userId);
}

export async function inactivateRule(db: Db, id: number, userId: number): Promise<void> {
  if (!(await db.exec("update green.commission_rules set status='Inativo', updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw notFound("Regra inválida.");
  }
  await audit(db, "commission_rule", id, "rule_inactivated", null, null, userId);
}

// ---- Resolução (green_commission_resolve) ----

/** same_start: quantas versões vigentes começam no mesmo dia da escolhida (empate, G32). */
export const activeVersionForDate = (db: Db, gradeId: number, date: string) =>
  db.one(
    `select *, (count(*) over (partition by valid_from))::int as same_start from green.commission_grade_versions
      where not deleted and status='Ativa' and grade_id=$1
        and (valid_from is null or valid_from<=$2::date) and (valid_until is null or valid_until>=$2::date)
      order by valid_from desc nulls last, id desc limit 1`,
    [gradeId, date],
  );

/**
 * operadora+plano > operadora+tipo > operadora > nome textual. Em cada tentativa, o menor ID ativo.
 * matched_by diz o nível que decidiu; candidates, quantas regras estavam empatadas nele.
 */
export async function findMatchingRule(db: Db, versionId: number, operatorId: number, operatorName: string | null, productType: string | null, planId: number): Promise<Row | null> {
  const attempts: [RuleMatch, string, unknown[]][] = [];
  if (operatorId && planId) attempts.push(["plan", "operator_id=$2 and plan_id=$3", [operatorId, planId]]);
  if (operatorId && productType) attempts.push(["type", "operator_id=$2 and green.fold(product_type)=green.fold($3)", [operatorId, productType]]);
  if (operatorId) attempts.push(["operator", "operator_id=$2", [operatorId]]);
  if (operatorName) attempts.push(["name", "green.contains(operator_name_text, $2)", [operatorName]]);
  for (const [matchedBy, condition, params] of attempts) {
    const row = await db.one(
      `select *, (count(*) over ())::int as candidates from green.commission_rules
        where not deleted and status='Ativo' and grade_version_id=$1 and ${condition} order by id limit 1`,
      [versionId, ...params],
    );
    if (row) return { ...row, matched_by: matchedBy };
  }
  return null;
}

export type RuleMatch = "plan" | "type" | "operator" | "name";
