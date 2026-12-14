/** Porte do motor de comissões (green_helper + Green_commission_installments_model, R057–R066). */
import { Decimal } from "decimal.js";
import {
  addMonths, can, competence, formatMoney, formatNumber, multiplierPercent, parseDateTimeInput, parseMoney, paymentStatus, round, sanitizeSchedule, text, toInt, validCommissionType,
  type ScheduleItem,
} from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { all, shownDate, type ListSql } from "../paging";
import { audit } from "./audit";
import { checkAgenda, once, seenVersion, type Outcome } from "./operations";
import { panelCard, panelFilters } from "./panel";
import { EXPECTED_VALUE, money, OPEN, OPEN_VALUE, OVERDUE, RECEIVED_VALUE } from "./commission-sql";
import { activeVersionForDate, findMatchingRule, ruleInstallments } from "./grades";
import { addSystemInteraction } from "./leads";
import { financeWhere, guardFinance } from "./scope";
import type { Viewer } from "../viewer";

type Input = Record<string, unknown>;

export const today = async (db: Db): Promise<string> => (await db.one("select current_date::text as d"))!.d as string;

// ---- Resolução e geração ----

export interface Resolution {
  status: "no_grade" | "no_version" | "no_rule" | "ok";
  version: Row | null;
  rule: Row | null;
  schedule: ScheduleItem[];
  multiplier: string | null;
  /** Parcelas cuja competência passou do mês do calendário (dia 29 a 31). */
  shifted: string[];
}

export async function resolveCommission(
  db: Db,
  input: { gradeId: number; saleValue: string; saleDate?: string | null; operatorId: number; operatorName: string | null; productType: string | null; planId: number },
): Promise<Resolution> {
  const result: Resolution = { status: "no_grade", version: null, rule: null, schedule: [], multiplier: null, shifted: [] };
  if (!input.gradeId) return result;
  const saleDate = input.saleDate || (await today(db));
  result.version = await activeVersionForDate(db, input.gradeId, saleDate);
  if (!result.version) return { ...result, status: "no_version" };
  const rule = await findMatchingRule(db, result.version.id, input.operatorId, input.operatorName, input.productType, input.planId);
  if (!rule) return { ...result, status: "no_rule" };
  result.rule = rule;

  const templates = await ruleInstallments(db, rule.id);
  if (!templates.length) return { ...result, status: "no_rule" };
  result.schedule = templates.map((t): ScheduleItem => {
    const rate = (t.commission_rate as string | null) ?? null;
    return {
      installment_no: t.installment_no,
      installment_label: t.installment_label,
      commission_type: "comissao",
      ...competence(addMonths(saleDate, t.due_offset_months)),
      commission_rate: rate,
      expected_amount: rate === null ? null : round(new Decimal(input.saleValue || 0).times(rate)).toFixed(2),
      commission_rule_id: rule.id,
      notes: t.notes,
    };
  });
  const month = (date: { due_month: number; due_year: number }) => date.due_year * 12 + date.due_month;
  result.shifted = templates
    .filter((t) => month(competence(addMonths(saleDate, t.due_offset_months))) !== month(competence(saleDate)) + Number(t.due_offset_months))
    .map((t) => (t.installment_label as string | null) || `${t.installment_no}ª`);
  result.multiplier =
    (rule.total_multiplier as string | null) ??
    templates.reduce((sum, t) => sum.plus(t.commission_rate ?? 0), new Decimal(0)).toFixed(4);
  return { ...result, status: "ok" };
}

const CRITERIA: Record<string, string> = { plan: "operadora e plano", type: "operadora e tipo de produto", operator: "operadora", name: "nome da operadora em texto livre" };

export const criterionLabel = (rule: Row): string => CRITERIA[rule.matched_by as string] ?? "-";

/** G32: o que explica a escolha da versão e da regra. Nada aqui entra em cálculo. */
export function resolutionNotes({ version, rule, shifted }: Resolution): string[] {
  const notes: string[] = [];
  if (version && version.same_start > 1) notes.push(`${version.same_start} versões ativas vigentes começam na mesma data: vale a cadastrada por último.`);
  if (!rule) return notes;
  if (rule.candidates > 1) notes.push(`${rule.candidates} regras atendem ao mesmo critério: vale a cadastrada primeiro.`);
  if (rule.matched_by === "operator" && (rule.plan_id || rule.product_type)) {
    notes.push("A regra aplicada foi cadastrada para outro plano ou tipo de produto: vale por ser a primeira regra da operadora.");
  }
  if (rule.lives_range_text) notes.push(`A faixa de vidas da regra (${rule.lives_range_text}) é só descritiva: o cálculo não a confere.`);
  if (shifted.length) notes.push(`Parcela(s) ${shifted.join(", ")}: o dia da venda não existe no mês esperado e a competência passa para o mês seguinte, como no sistema anterior.`);
  return notes;
}

/** A regra de onde saíram as parcelas da venda, preferindo a da versão congelada. */
export const appliedRule = (db: Db, saleId: number) =>
  db.one(
    `select g.name as grade_name, v.version_name, v.valid_from, v.valid_until, coalesce(o.name, r.operator_name_text) as operator_name,
            coalesce(r.product_name, p.name, r.product_type) as product_name, r.deleted as removed
       from green.sales s
       join green.commission_rules r on r.id in (
              select i.commission_rule_id from green.commission_installments i where i.sale_id=s.id and not i.deleted and i.status <> 'Cancelado')
       join green.commission_grade_versions v on v.id=r.grade_version_id
       join green.commission_grades g on g.id=v.grade_id
       left join green.operators o on o.id=r.operator_id
       left join green.plans p on p.id=r.plan_id
      where s.id=$1
      order by (r.grade_version_id = s.commission_grade_version_id) is true desc, r.id desc limit 1`,
    [saleId],
  );

// ---- Agenda da venda ----

export const CANCELLED_SALE = ["Cancelada", "Estornada"];
const ADJUSTMENT_LABEL = "Ajuste manual";

export interface ScheduleResult {
  created: number;
  updated: number;
  unchanged: number;
  /** Já tinham recebimento ou estorno: ficaram como estavam e ocupam o lugar na nova agenda. */
  preserved: number;
  /** Novo cálculo menos o previsto das parcelas recebidas que foram mantidas. */
  preservedDifference: string;
  cancelled: number;
}

export const scheduleCount = (r: ScheduleResult) => r.created + r.updated + r.unchanged;

export function scheduleDetails(r: ScheduleResult): string {
  const notes: string[] = [];
  if (r.preserved) notes.push(`${r.preserved} já recebida(s) ou estornada(s) mantida(s) sem duplicar.`);
  if (!new Decimal(r.preservedDifference).isZero()) notes.push(`O novo cálculo difere em ${formatMoney(r.preservedDifference)} nessas parcelas: se for devido, registre um ajuste.`);
  if (r.cancelled) notes.push(`${r.cancelled} parcela(s) em aberto fora da nova agenda cancelada(s).`);
  return notes.map((n) => ` ${n}`).join("");
}

/** Comissão se identifica pelo número da parcela; bônus e demais, pelo tipo. */
const slot = (row: Row) => (row.commission_type === "comissao" ? `comissao:${row.installment_no}` : String(row.commission_type));
const settled = (row: Row) =>
  ["Recebido", "Divergente", "Estornado"].includes(row.status) || (row.status === "Cancelado" && !new Decimal(row.received_amount).isZero());
const rank = (row: Row) => (settled(row) ? 0 : row.status === "Parcial" ? 1 : 2);

const NUMERIC = new Set(["commission_rule_id", "installment_no", "due_month", "due_year", "base_amount", "commission_rate", "expected_amount", "legacy_rate", "legacy_amount"]);
const same = (row: Row, next: Row) =>
  Object.entries(next).every(([key, value]) => {
    const old = row[key] ?? null;
    if (value === null || old === null) return value === old;
    return NUMERIC.has(key) ? new Decimal(old).equals(value) : String(old) === String(value);
  });

/**
 * Concilia a agenda da venda com a nova, sem duplicar valores (gerar de novo não muda nada):
 * - recebidas, divergentes e estornadas ficam como estão e ocupam o seu lugar;
 * - parcial guarda o pagamento e passa a esperar o novo valor;
 * - em aberto é atualizada no lugar;
 * - o que sobrou em aberto é cancelado. Ajustes manuais não são tocados.
 * Deve rodar dentro de transação. Devolve null se a venda não existir.
 */
export async function generateForSale(db: Db, saleId: number, schedule: ScheduleItem[], userId: number): Promise<ScheduleResult | null> {
  const sale = await db.one("select * from green.sales where id=$1 and not deleted for update", [saleId]);
  if (!sale) return null;
  if (CANCELLED_SALE.includes(sale.status)) {
    throw new BusinessError("A venda está cancelada ou estornada: não é possível gerar comissões. Se houver valor a registrar, use um ajuste manual.");
  }

  const now = competence(await today(db));
  const items = schedule.flatMap((item, index): Row[] => {
    const type = validCommissionType(item.commission_type);
    const rate = item.commission_rate ? round(item.commission_rate, 4).toFixed(4) : null;
    const legacyAmount = item.legacy_amount ?? null;
    const expected =
      item.expected_amount !== null && item.expected_amount !== undefined && item.expected_amount !== ""
        ? new Decimal(item.expected_amount)
        : rate === null
          ? new Decimal(0)
          : new Decimal(sale.sale_value).times(item.commission_rate!);
    if (expected.lte(0) && type !== "estorno" && legacyAmount === null) return [];

    const month = item.due_month || now.due_month;
    const year = item.due_year || now.due_year;
    return [{
      commission_rule_id: item.commission_rule_id || null,
      installment_no: item.installment_no ?? index + 1,
      installment_label: item.installment_label || null,
      commission_type: type,
      due_month: month,
      due_year: year,
      due_date: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-10`,
      base_amount: sale.sale_value,
      commission_rate: rate,
      expected_amount: round(expected).toFixed(2),
      legacy_rate: item.legacy_rate ? round(item.legacy_rate, 4).toFixed(4) : rate,
      legacy_amount: legacyAmount,
      legacy_month_name: item.legacy_month_name?.trim() || null,
      notes: item.notes ?? null,
    }];
  });

  const types = new Set(["comissao", ...items.map((i) => i.commission_type)]);
  const current = (await db.query("select * from green.commission_installments where sale_id=$1 and not deleted order by id for update", [saleId]))
    .filter((row) => types.has(row.commission_type) && row.installment_label !== ADJUSTMENT_LABEL && (row.status !== "Cancelado" || settled(row)));
  const pool = new Map<string, Row[]>();
  for (const row of current.sort((a, b) => rank(a) - rank(b) || a.id - b.id)) pool.set(slot(row), [...(pool.get(slot(row)) ?? []), row]);

  const result = { created: 0, updated: 0, unchanged: 0, preserved: 0, cancelled: 0 };
  let difference = new Decimal(0);
  for (const item of items) {
    const row = pool.get(slot(item))?.shift();
    if (!row) {
      await db.insert("commission_installments", { ...item, sale_id: saleId, status: "Previsto", created_by: userId, updated_by: userId });
      result.created++;
      continue;
    }
    if (settled(row)) {
      result.preserved++;
      if (row.status === "Recebido" || row.status === "Divergente") difference = difference.plus(item.expected_amount).minus(row.expected_amount);
      continue;
    }
    const next: Row = { ...item, installment_label: item.installment_label ?? row.installment_label, notes: item.notes ?? row.notes };
    if (row.status === "Parcial") next.status = paymentStatus(row.received_amount, item.expected_amount);
    if (same(row, next)) {
      result.unchanged++;
      continue;
    }
    await db.update("commission_installments", row.id, { ...next, updated_by: userId });
    result.updated++;
  }

  for (const row of [...pool.values()].flat()) {
    if (settled(row)) continue;
    await db.update("commission_installments", row.id, { status: "Cancelado", updated_by: userId });
    result.cancelled++;
  }
  return { ...result, preservedDifference: difference.toFixed(2) };
}

/**
 * Venda cancelada ou estornada: encerra o saldo que ainda ia vencer. O que já entrou continua registrado,
 * o que venceu fica para conferência e devoluções lançadas (valores negativos) não são apagadas.
 * Nenhum estorno é criado.
 */
const pendingOfSale = (db: Db, saleId: number, lock = false) =>
  db.query(
    `select i.id, i.status, i.expected_amount, i.received_amount, ${OVERDUE} is true as overdue from green.commission_installments i
      where i.sale_id=$1 and not i.deleted and ${OPEN} and i.commission_type <> 'estorno' and i.expected_amount >= 0
      order by i.id${lock ? " for update" : ""}`,
    [saleId],
  );

/** G34: o que o cancelamento da venda faria com as comissões, sem gravar. */
export async function cancellationImpact(db: Db, saleId: number) {
  const rows = await pendingOfSale(db, saleId);
  const balance = (list: Row[]) => ({
    count: list.length,
    amount: list.reduce((sum, r) => sum.plus(r.expected_amount).minus(r.received_amount), new Decimal(0)).toFixed(2),
  });
  const received = await db.one(`select ${money(RECEIVED_VALUE)} as v from green.commission_installments i where i.sale_id=$1 and not i.deleted`, [saleId]);
  return { future: balance(rows.filter((r) => !r.overdue)), overdue: balance(rows.filter((r) => r.overdue)), received: received!.v as string };
}

export async function cancelFutureInstallments(db: Db, saleId: number, userId: number): Promise<{ cancelled: number; overdueKept: number }> {
  const rows = await pendingOfSale(db, saleId, true);
  const future = rows.filter((r) => !r.overdue);
  const overdueKept = rows.length - future.length;
  if (future.length) {
    await db.exec("update green.commission_installments set status='Cancelado', updated_by=$2 where id = any($1::int[])", [future.map((r) => r.id), userId]);
    await audit(db, "sale", saleId, "commissions_cancelled_with_sale", future, { cancelled: future.map((r) => r.id), overdue_kept: overdueKept }, userId);
  }
  return { cancelled: future.length, overdueKept };
}

export interface GradeGeneration {
  status: "no_sale" | "no_grade" | "no_version" | "no_rule" | "ok";
  count: number;
  /** Frases sobre o que foi mantido ou cancelado na conciliação. */
  details: string;
  multiplier: string | null;
  version_id: number | null;
  rule_id: number | null;
}

/** green_generate_commission_for_sale: congela a versão usada na venda. */
export async function generateFromGrade(database: Db, saleId: number, gradeId: number, userId: number): Promise<GradeGeneration> {
  const empty = { count: 0, details: "", multiplier: null, version_id: null, rule_id: null };
  return database.tx(async (db) => {
    const sale = await db.one(
      `select s.*, o.name as operator_name, p.product_type as plan_product_type from green.sales s
         left join green.operators o on o.id=s.operator_id
         left join green.plans p on p.id=s.plan_id
        where s.id=$1 and not s.deleted for update of s`,
      [saleId],
    );
    if (!sale) return { status: "no_sale", ...empty };
    if (!gradeId) return { status: "no_grade", ...empty };

    const resolved = await resolveCommission(db, {
      gradeId,
      saleValue: sale.sale_value,
      saleDate: sale.sale_date,
      operatorId: sale.operator_id ?? 0,
      operatorName: sale.operator_name,
      productType: sale.plan_product_type,
      planId: sale.plan_id ?? 0,
    });
    const versionId: number | null = resolved.version?.id ?? null;
    const ruleId: number | null = resolved.rule?.id ?? null;

    if (resolved.status !== "ok") {
      await db.update("sales", saleId, {
        commission_grade_id: gradeId,
        commission_grade_version_id: versionId,
        commission_status: "comissao_nao_configurada",
        updated_by: userId,
      });
      return { status: resolved.status, count: 0, details: "", multiplier: null, version_id: versionId, rule_id: ruleId };
    }

    const schedule = (await generateForSale(db, saleId, resolved.schedule, userId))!;
    const count = scheduleCount(schedule);
    // Recalcular usa a versão vigente na data da venda: se ela não for a congelada, a mensagem diz.
    const previous: number | null = sale.commission_grade_version_id;
    let change = "";
    if (previous && previous !== versionId) {
      const before = await db.one("select version_name from green.commission_grade_versions where id=$1", [previous]);
      change = ` A versão da grade mudou de "${before?.version_name ?? previous}" para "${resolved.version!.version_name}".`;
    }
    await db.update("sales", saleId, {
      commission_grade_id: gradeId,
      commission_grade_version_id: versionId,
      total_commission_multiplier: resolved.multiplier,
      commission_status: "comissao_gerada",
      updated_by: userId,
    });
    await audit(db, "sale", saleId, "commission_generated_from_grade", null,
      { grade_id: gradeId, grade_version_id: versionId, previous_version_id: previous, rule_id: ruleId, multiplier: resolved.multiplier, ...schedule }, userId);
    return { status: "ok", count, details: scheduleDetails(schedule) + change, multiplier: resolved.multiplier, version_id: versionId, rule_id: ruleId };
  });
}

/** F07: vendas em vigor sem nenhuma parcela. É a fila do financeiro; nada é calculado aqui. */
export function pendingSales(viewer: Viewer): ListSql {
  const w = new Where();
  w.add(financeWhere(w, viewer));
  return {
    sql: `select s.id, s.sale_code, s.sale_date, s.sale_value, s.lead_id, c.name as client_name, o.name as operator_name,
                 nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name, greatest(current_date - s.sale_date, 0) as age_days
            from green.sales s
            join green.clients c on c.id=s.client_id
            left join green.operators o on o.id=s.operator_id
            left join green.profiles u on u.id=s.consultant_id
           where not s.deleted and s.status not in ('Cancelada','Estornada')
             and not exists (select 1 from green.commission_installments i where i.sale_id=s.id and not i.deleted and i.status not in ('Cancelado','Estornado'))${w.and()}`,
    params: w.params,
    order: "x.sale_date, x.id",
    tiebreak: "x.id",
    search: ["x.sale_code", "x.client_name", "x.operator_name", "x.responsible_name"],
    sorts: { sale_code: "x.sale_code", client_name: "green.fold(x.client_name)", sale_date: "x.sale_date", sale_value: "x.sale_value", responsible_name: "green.fold(x.responsible_name)", age_days: "x.age_days" },
  };
}

/** R061: geração manual a partir do modal (agenda em linhas + bônus opcional). */
export async function generateManual(database: Db, viewer: Viewer, input: Input): Promise<string> {
  const userId = viewer.id;
  const saleId = toInt(input.sale_id) || toInt(input.id);
  return database.tx(async (db) => {
    const date = await today(db);
    const schedule = sanitizeSchedule(input.schedule, date);
    const bonus = parseMoney(input.bonus_amount);
    if (bonus !== null && new Decimal(bonus).gt(0)) {
      const now = competence(date);
      schedule.push(
        ...sanitizeSchedule(
          [{
            installment_no: schedule.length + 1, commission_type: "bonus",
            due_month: toInt(input.bonus_due_month) || now.due_month, due_year: toInt(input.bonus_due_year) || now.due_year,
            expected_amount: bonus, notes: text(input.bonus_notes) ?? "Bonus informado manualmente.",
          }],
          date,
        ),
      );
    }
    if (!saleId || !schedule.length) throw new BusinessError("Informe a venda e ao menos uma parcela.");
    await guardFinance(db, viewer, saleId);
    const result = await generateForSale(db, saleId, schedule, userId);
    if (result === null) throw new BusinessError("Nao foi possivel gerar. Verifique venda ou parcelas ja recebidas.");
    await audit(db, "sale", saleId, "commission_generated", null, { schedule, ...result }, userId);
    return `${scheduleCount(result)} parcela(s) gerada(s).${scheduleDetails(result)}`;
  });
}

// ---- Consultas ----

/** O recorte de um cartão do painel: as parcelas que entram naquela soma, com os filtros do painel. */
function restrictCommissions(w: Where, viewer: Viewer, filters: Input) {
  const is = panelCard(filters, "commissions");
  if (!is) return;
  const inner = commissionScope(viewer, { ...panelFilters(filters) }, new Where(w.params));
  w.add(`i.id in (select i.id ${COMMISSION_FROM} where not i.deleted${inner.and()} and (${is}))`);
}

function commissionFilters(viewer: Viewer, filters: Input, w = new Where()) {
  w.add(financeWhere(w, viewer));
  for (const field of ["id", "sale_id", "due_month", "due_year"]) {
    const value = toInt(filters[field]);
    if (value) w.add(`i.${field}=${w.param(value)}`);
  }
  for (const field of ["status", "commission_type"]) {
    const value = text(filters[field]);
    if (value) w.add(`i.${field}=${w.param(value)}`);
  }
  for (const field of ["operator_id", "consultant_id", "client_id"]) {
    const value = toInt(filters[field]);
    if (value) w.add(`s.${field}=${w.param(value)}`);
  }
  const saleCode = String(filters.sale_code ?? "");
  if (saleCode) w.add(`green.contains(s.sale_code, ${w.param(saleCode)})`);
  const client = String(filters.client_search ?? "");
  if (client) w.add(`green.contains(c.name, ${w.param(client)})`);
  if (toInt(filters.only_overdue)) w.add(OVERDUE);
  if (toInt(filters.only_divergent)) w.add("i.status not in ('Cancelado','Estornado') and i.received_amount > 0 and round(i.received_amount - i.expected_amount, 2) <> 0");
  return w;
}

export function installmentList(viewer: Viewer, filters: Input = {}): ListSql {
  const w = commissionFilters(viewer, filters);
  restrictCommissions(w, viewer, filters);
  return {
    sql: `select i.*, (${RECEIVED_VALUE} - ${EXPECTED_VALUE})::numeric(14,2) as difference_amount, (${OPEN_VALUE})::numeric(14,2) as open_amount, s.sale_code, s.sale_value, s.plan_name, s.lead_id, s.consultant_id,
            c.name as client_name, o.name as operator_name, nullif(trim(u.first_name || ' ' || u.last_name), '') as consultant_name
       from green.commission_installments i
       join green.sales s on s.id=i.sale_id and not s.deleted
       join green.clients c on c.id=s.client_id
       left join green.operators o on o.id=s.operator_id
       left join green.profiles u on u.id=s.consultant_id and not u.deleted
      where not i.deleted${w.and()}`,
    params: w.params,
    order: "x.due_year desc, x.due_month desc, x.installment_no, x.id",
    tiebreak: "x.id",
    search: [
      "lpad(x.due_month::text, 2, '0') || '/' || x.due_year", "x.client_name", "x.sale_code", "x.operator_name", "x.consultant_name",
      "x.plan_name", "x.commission_type", "x.status", "x.expected_amount", "x.received_amount", shownDate("x.paid_at"),
    ],
    sorts: {
      competence: "x.due_year * 100 + x.due_month", client_name: "green.fold(x.client_name)", sale_code: "x.sale_code",
      operator_name: "green.fold(x.operator_name)", consultant_name: "green.fold(x.consultant_name)", plan_name: "green.fold(x.plan_name)",
      sale_value: "x.sale_value", commission_type: "x.commission_type", installment_no: "x.installment_no", commission_rate: "x.commission_rate",
      expected_amount: "x.expected_amount", received_amount: "x.received_amount", difference_amount: "x.difference_amount", open_amount: "x.open_amount",
      status: "x.status", paid_at: "x.paid_at",
    },
  };
}

export const listInstallments = (db: Db, viewer: Viewer, filters: Input = {}) => all(db, installmentList(viewer, filters));

export const getInstallment = async (db: Db, viewer: Viewer, id: number): Promise<Row | null> =>
  id > 0 ? ((await listInstallments(db, viewer, { id }))[0] ?? null) : null;

/** Recorte dos totais: filtros da lista mais período (vencimento) e dados do lead. */
export function commissionScope(viewer: Viewer, filters: Input = {}, into = new Where()) {
  const w = commissionFilters(viewer, filters, into);
  for (const [field, op] of [["date_from", ">="], ["date_to", "<="]] as const) {
    const value = text(filters[field]);
    if (value) w.add(`i.due_date ${op} ${w.param(value)}::date`);
  }
  for (const field of ["source_id", "status_id"]) {
    const value = toInt(filters[field]);
    if (value) w.add(`l.${field}=${w.param(value)}`);
  }
  const temperature = text(filters.temperature);
  if (temperature) w.add(`l.temperature=${w.param(temperature)}`);
  return w;
}

export const COMMISSION_FROM = `from green.commission_installments i
  join green.sales s on s.id=i.sale_id and not s.deleted
  join green.clients c on c.id=s.client_id
  left join green.leads l on l.id=s.lead_id and not l.deleted`;

/** get_totals: "Divergente" conta como recebido e fica fora do aberto/vencido. */
export async function totals(db: Db, viewer: Viewer, filters: Input = {}) {
  const w = commissionScope(viewer, filters);
  restrictCommissions(w, viewer, filters);
  return (await db.one(
    `select ${money(EXPECTED_VALUE)} as expected_amount_total,
            ${money(RECEIVED_VALUE)} as received_amount_total,
            ${money(OPEN_VALUE)} as open_amount_total,
            ${money(OPEN_VALUE, "i.due_date < current_date")} as overdue_amount_total,
            ${money(`${RECEIVED_VALUE} - ${EXPECTED_VALUE}`)} as difference_amount_total,
            ${money(EXPECTED_VALUE, "i.commission_type='bonus'")} as bonus_expected_total,
            ${money("i.expected_amount", "i.commission_type='estorno' and i.status <> 'Cancelado'")} as reversal_amount_total,
            ${money(RECEIVED_VALUE, "i.status='Parcial'")} as partial_received_total,
            ${money("i.received_amount - i.expected_amount", "i.status='Divergente'")} as divergence_amount_total
       ${COMMISSION_FROM} where not i.deleted${w.and()}`,
    w.params,
  ))!;
}

// ---- Memória de cálculo (G33) ----

const money2 = (value: Decimal.Value) => `R$ ${formatNumber(new Decimal(value).toFixed(2))}`;

/** De onde veio o esperado da parcela, com a conta quando houve uma. Só explica o que está gravado. */
async function calculationOf(db: Db, row: Row): Promise<{ origin: string; computed: string | null; lines: string[] }> {
  const rate = row.commission_rate as string | null;
  const computed = rate === null ? null : round(new Decimal(row.base_amount).times(rate)).toFixed(2);
  const account = computed === null ? null : `${money2(row.base_amount)} × ${multiplierPercent(rate)} = ${money2(computed)}`;
  const differs = computed !== null && !new Decimal(computed).equals(row.expected_amount);
  const result = (origin: string, lines: (string | null | false)[]) => ({ origin, computed, lines: lines.filter(Boolean) as string[] });
  const informed = `Valor esperado informado: ${money2(row.expected_amount)}.`;

  if (row.commission_type === "ajuste" || row.installment_label === ADJUSTMENT_LABEL) return result("ajuste", ["Ajuste manual, sem cálculo por percentual.", informed]);
  if (row.legacy_amount !== null || row.legacy_month_name) {
    return result("planilha", ["Importada da planilha.", row.legacy_amount !== null && `Valor na planilha: ${money2(row.legacy_amount)}.`, account, differs && informed]);
  }
  if (row.commission_rule_id) {
    const rule = await db.one(
      `select g.name as grade_name, v.version_name from green.commission_rules r
         join green.commission_grade_versions v on v.id=r.grade_version_id join green.commission_grades g on g.id=v.grade_id where r.id=$1`,
      [row.commission_rule_id],
    );
    return result("grade", [rule && `Grade ${rule.grade_name}, versão ${rule.version_name}.`, account, differs && `O esperado gravado é ${money2(row.expected_amount)}.`]);
  }
  return result("manual", ["Agenda lançada à mão.", account && !differs ? account : informed]);
}

const EVENTS: Record<string, string> = {
  commission_paid: "Baixa", commission_cancelled: "Cancelamento", commission_reversed: "Estorno", commission_adjustment_created: "Ajuste criado",
};

export async function installmentDetail(db: Db, viewer: Viewer, id: number) {
  const installment = await getInstallment(db, viewer, id);
  if (!installment) return null;
  const read = (value: unknown): Row => (value ? JSON.parse(String(value)) : {});
  const history = !can(viewer, "green_crm_view_audit")
    ? null
    : (await db.query(
        `select a.action, a.created_at, a.old_data, a.new_data, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name
           from green.audit_logs a left join green.profiles u on u.id=a.user_id
          where not a.deleted and a.entity_type='commission' and a.entity_id=$1 order by a.id`,
        [id],
      )).map((event) => {
        const before = read(event.old_data);
        const after = read(event.new_data);
        const paid = event.action === "commission_paid";
        return {
          label: EVENTS[event.action as string] ?? (event.action as string),
          at: event.created_at as string,
          user_name: (event.user_name ?? null) as string | null,
          amount: paid ? new Decimal(after.received_amount ?? 0).minus(before.received_amount ?? 0).toFixed(2) : ((after.amount ?? null) as string | null),
          paid_at: paid ? ((after.paid_at ?? null) as string | null) : null,
          notes: ((paid ? after.payment_method : after.notes) ?? null) as string | null,
        };
      });
  return { data: installment, calculation: await calculationOf(db, installment), history };
}

// ---- Baixa, cancelamento, estorno e ajuste ----

/** Trava a parcela e confere o alcance pela venda; fora dele, é como se não existisse. */
async function lockInstallment(db: Db, viewer: Viewer, id: number): Promise<Row | null> {
  const row = await db.one("select * from green.commission_installments where id=$1 and not deleted for update", [id]);
  if (!row || !(await getInstallment(db, viewer, id))) return null;
  return row;
}

/** A tela mostrou outra situação: conflito, sem somar nem sobrescrever. */
const stale = (row: Row) =>
  new BusinessError(`Esta parcela mudou: já constam R$ ${formatNumber(row.received_amount)} recebidos e a situação é "${row.status}". Feche a janela e confira antes de continuar.`, 409);

export async function registerPayment(database: Db, viewer: Viewer, input: Input): Promise<Outcome> {
  const userId = viewer.id;
  const id = toInt(input.id);
  const amount = parseMoney(input.received_amount);
  if (amount === null || new Decimal(amount).lte(0)) throw new BusinessError("Valor recebido deve ser maior que zero.");
  const paidAt = parseDateTimeInput(input.paid_at);
  if (!paidAt) throw new BusinessError("Informe a data de pagamento.");

  return database.tx(async (db) => {
    // A trava evita que duas baixas simultâneas percam um dos valores.
    const row = await lockInstallment(db, viewer, id);
    if (!row) throw new BusinessError("Nao foi possivel registrar a baixa.");
    return once(db, viewer, input, "payment", id, async () => {
      if (["Cancelado", "Estornado"].includes(row.status)) throw new BusinessError("Nao foi possivel registrar a baixa.");
      // Outra pessoa já lançou algo nesta parcela: somar por cima duplicaria o recebimento.
      if (seenVersion(input) !== row.version) throw stale(row);
      const before = await getInstallment(db, viewer, id);
      const total = new Decimal(row.received_amount).plus(round(amount));
      await db.update("commission_installments", id, {
        received_amount: total.toFixed(2),
        paid_at: paidAt,
        // Campo em branco não apaga o que já estava registrado.
        payment_method: text(input.payment_method) ?? undefined,
        notes: text(input.notes) ?? undefined,
        status: paymentStatus(total, row.expected_amount),
        updated_by: userId,
      });
      const after = await getInstallment(db, viewer, id);
      await audit(db, "commission", id, "commission_paid", before, after, userId);
      if (after?.lead_id) {
        await addSystemInteraction(db, after.lead_id, "Baixa de comissão",
          `Baixa de comissão registrada. Recebido: R$ ${formatNumber(after.received_amount)}. Esperado: R$ ${formatNumber(after.expected_amount)}.`, userId);
      }
      return { message: "Baixa registrada." };
    });
  });
}

export async function cancelInstallment(database: Db, viewer: Viewer, id: number, input: Input): Promise<Outcome> {
  const userId = viewer.id;
  return database.tx(async (db) => {
    const row = await lockInstallment(db, viewer, id);
    if (!row) throw notFound("Parcela inválida.");
    return once(db, viewer, input, "cancel", id, async () => {
      const outcome = { message: "Comissao cancelada." };
      if (row.status === "Cancelado") return outcome;
      if (["Recebido", "Divergente", "Estornado"].includes(row.status)) {
        throw new BusinessError("Parcela já recebida ou estornada não pode ser cancelada. Se o valor foi devolvido, use o estorno.");
      }
      if (seenVersion(input) !== row.version) throw stale(row);
      // O PHP gravava observação vazia ao cancelar pela lista; aqui a existente é mantida.
      // Numa parcial, só o saldo deixa de ser esperado: o que entrou continua contando.
      await db.update("commission_installments", id, { status: "Cancelado", notes: text(input.notes) ?? undefined, updated_by: userId });
      await audit(db, "commission", id, "commission_cancelled", { status: row.status, expected_amount: row.expected_amount, received_amount: row.received_amount }, null, userId);
      return outcome;
    });
  });
}

export async function reverseInstallment(database: Db, viewer: Viewer, id: number, input: Input): Promise<Outcome> {
  const userId = viewer.id;
  const notes = String(input.notes ?? "").trim();
  if (!notes) throw new BusinessError("Informe a justificativa do estorno.");
  return database.tx(async (db) => {
    const row = await lockInstallment(db, viewer, id);
    if (!row) throw new BusinessError("Parcela inválida.");
    return once(db, viewer, input, "reverse", id, async () => {
      if (row.status === "Estornado") throw new BusinessError("Parcela já estornada.");
      if (seenVersion(input) !== row.version) throw stale(row);
      const before = await getInstallment(db, viewer, id);
      await db.update("commission_installments", id, { status: "Estornado", notes, updated_by: userId });
      await audit(db, "commission", id, "commission_reversed", before, await getInstallment(db, viewer, id), userId);
      return { message: "Comissão estornada." };
    });
  });
}

export async function createAdjustment(database: Db, viewer: Viewer, input: Input): Promise<Outcome> {
  const userId = viewer.id;
  const saleId = toInt(input.sale_id);
  const amount = parseMoney(input.amount);
  if (!saleId || amount === null) throw new BusinessError("Informe a venda e o valor do ajuste.");
  const notes = String(input.notes ?? "").trim();
  if (!notes) throw new BusinessError("A justificativa do ajuste é obrigatória.");
  return database.tx(async (db) => {
    const sale = await guardFinance(db, viewer, saleId, { lock: true, message: "Não foi possível criar o ajuste." });
    return once(db, viewer, input, "adjustment", saleId, async () => {
      await checkAgenda(db, saleId, input);
      const now = competence(await today(db));
      const month = toInt(input.due_month) || now.due_month;
      const year = toInt(input.due_year) || now.due_year;
      if (month < 1 || month > 12 || year < 2000 || year > 9999) throw new BusinessError("Competência inválida.");
      const last = await db.one("select coalesce(max(installment_no), 0) as n from green.commission_installments where sale_id=$1 and not deleted", [saleId]);
      const id = await db.insert("commission_installments", {
        sale_id: saleId,
        installment_no: Number(last!.n) + 1,
        installment_label: ADJUSTMENT_LABEL,
        commission_type: "ajuste",
        due_month: month,
        due_year: year,
        due_date: `${year}-${String(month).padStart(2, "0")}-10`,
        base_amount: sale.sale_value,
        expected_amount: round(amount).toFixed(2),
        status: "Previsto",
        notes,
        created_by: userId,
        updated_by: userId,
      });
      await audit(db, "commission", id, "commission_adjustment_created", null, { sale_id: saleId, amount: round(amount).toFixed(2), notes }, userId);
      return { message: "Ajuste manual registrado.", id };
    });
  });
}
