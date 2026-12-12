/** Porte do motor de comissões (green_helper + Green_commission_installments_model, R057–R066). */
import { Decimal } from "decimal.js";
import {
  addMonths, competence, formatNumber, parseDateTimeInput, parseMoney, paymentStatus, round, sanitizeSchedule, text, toInt, validCommissionType,
  type ScheduleItem,
} from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit } from "./audit";
import { activeVersionForDate, findMatchingRule, ruleInstallments } from "./grades";
import { addSystemInteraction } from "./leads";

type Input = Record<string, unknown>;

export const today = async (db: Db): Promise<string> => (await db.one("select current_date::text as d"))!.d as string;

// ---- Resolução e geração ----

export interface Resolution {
  status: "no_grade" | "no_version" | "no_rule" | "ok";
  version: Row | null;
  rule: Row | null;
  schedule: ScheduleItem[];
  multiplier: string | null;
}

export async function resolveCommission(
  db: Db,
  input: { gradeId: number; saleValue: string; saleDate?: string | null; operatorId: number; operatorName: string | null; productType: string | null; planId: number },
): Promise<Resolution> {
  const result: Resolution = { status: "no_grade", version: null, rule: null, schedule: [], multiplier: null };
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
  result.multiplier =
    (rule.total_multiplier as string | null) ??
    templates.reduce((sum, t) => sum.plus(t.commission_rate ?? 0), new Decimal(0)).toFixed(4);
  return { ...result, status: "ok" };
}

/**
 * generate_for_sale: cancela por status o que está Previsto/A receber e grava a nova agenda.
 * Deve rodar dentro de transação. Devolve null se a venda não existir.
 */
export async function generateForSale(db: Db, saleId: number, schedule: ScheduleItem[], userId: number): Promise<number | null> {
  const sale = await db.one("select * from green.sales where id=$1 and not deleted for update", [saleId]);
  if (!sale) return null;
  await db.exec(
    "update green.commission_installments set status='Cancelado', updated_by=$2 where sale_id=$1 and status in ('Previsto','A receber')",
    [saleId, userId],
  );
  const now = competence(await today(db));
  let count = 0;
  for (const [index, item] of schedule.entries()) {
    const type = validCommissionType(item.commission_type);
    const rate = item.commission_rate || null;
    const legacyAmount = item.legacy_amount ?? null;
    const expected =
      item.expected_amount !== null && item.expected_amount !== undefined && item.expected_amount !== ""
        ? new Decimal(item.expected_amount)
        : rate === null
          ? new Decimal(0)
          : new Decimal(sale.sale_value).times(rate);
    if (expected.lte(0) && type !== "estorno" && legacyAmount === null) continue;

    const month = item.due_month || now.due_month;
    const year = item.due_year || now.due_year;
    await db.insert("commission_installments", {
      sale_id: saleId,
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
      legacy_rate: item.legacy_rate ?? rate,
      legacy_amount: legacyAmount,
      legacy_month_name: item.legacy_month_name?.trim() || null,
      status: "Previsto",
      notes: item.notes ?? null,
      created_by: userId,
      updated_by: userId,
    });
    count++;
  }
  return count;
}

export interface GradeGeneration {
  status: "no_sale" | "no_grade" | "no_version" | "no_rule" | "ok";
  count: number;
  multiplier: string | null;
  version_id: number | null;
  rule_id: number | null;
}

/** green_generate_commission_for_sale: congela a versão usada na venda. */
export async function generateFromGrade(database: Db, saleId: number, gradeId: number, userId: number): Promise<GradeGeneration> {
  const empty = { count: 0, multiplier: null, version_id: null, rule_id: null };
  return database.tx(async (db) => {
    const sale = await db.one(
      `select s.*, o.name as operator_name, p.product_type as plan_product_type from green.sales s
         left join green.operators o on o.id=s.operator_id
         left join green.plans p on p.id=s.plan_id
        where s.id=$1 and not s.deleted`,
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
      return { status: resolved.status, count: 0, multiplier: null, version_id: versionId, rule_id: ruleId };
    }

    const count = (await generateForSale(db, saleId, resolved.schedule, userId)) ?? 0;
    await db.update("sales", saleId, {
      commission_grade_id: gradeId,
      commission_grade_version_id: versionId,
      total_commission_multiplier: resolved.multiplier,
      commission_status: "comissao_gerada",
      updated_by: userId,
    });
    await audit(db, "sale", saleId, "commission_generated_from_grade", null,
      { grade_id: gradeId, grade_version_id: versionId, rule_id: ruleId, multiplier: resolved.multiplier, installments: count }, userId);
    return { status: "ok", count, multiplier: resolved.multiplier, version_id: versionId, rule_id: ruleId };
  });
}

/** R061: geração manual a partir do modal (agenda em linhas + bônus opcional). */
export async function generateManual(database: Db, input: Input, userId: number): Promise<number> {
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
    const count = await generateForSale(db, saleId, schedule, userId);
    if (count === null) throw new BusinessError("Nao foi possivel gerar. Verifique venda ou parcelas ja recebidas.");
    await audit(db, "sale", saleId, "commission_generated", null, schedule, userId);
    return count;
  });
}

// ---- Consultas ----

function commissionFilters(filters: Input) {
  const w = new Where();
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
  if (toInt(filters.only_overdue)) w.add("i.due_date < current_date and i.status not in ('Recebido','Cancelado','Estornado')");
  if (toInt(filters.only_divergent)) w.add("i.received_amount > 0 and round(i.received_amount - i.expected_amount, 2) <> 0");
  return w;
}

export function listInstallments(db: Db, filters: Input = {}) {
  const w = commissionFilters(filters);
  return db.query(
    `select i.*, i.received_amount - i.expected_amount as difference_amount, s.sale_code, s.sale_value, s.plan_name, s.lead_id, s.consultant_id,
            c.name as client_name, o.name as operator_name, nullif(trim(u.first_name || ' ' || u.last_name), '') as consultant_name
       from green.commission_installments i
       join green.sales s on s.id=i.sale_id
       join green.clients c on c.id=s.client_id
       left join green.operators o on o.id=s.operator_id
       left join green.profiles u on u.id=s.consultant_id and not u.deleted
      where not i.deleted${w.and()}
      order by i.due_year desc, i.due_month desc, i.installment_no, i.id`,
    w.params,
  );
}

export const getInstallment = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listInstallments(db, { id }))[0] ?? null) : null);

/** get_totals: "Divergente" conta como recebido e fica fora do aberto/vencido. */
export async function totals(db: Db, filters: Input = {}) {
  const w = commissionFilters(filters);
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

  const live = "i.status not in ('Cancelado','Estornado')";
  const open = "i.status not in ('Recebido','Cancelado','Estornado','Divergente')";
  const sum = (condition: string, value: string) => `coalesce(sum(case when ${condition} then ${value} else 0 end), 0)::numeric(14,2)`;
  return (await db.one(
    `select ${sum(live, "i.expected_amount")} as expected_amount_total,
            ${sum("i.status in ('Recebido','Parcial','Divergente')", "i.received_amount")} as received_amount_total,
            ${sum(open, "i.expected_amount - i.received_amount")} as open_amount_total,
            ${sum(`i.due_date < current_date and ${open}`, "i.expected_amount - i.received_amount")} as overdue_amount_total,
            ${sum(live, "i.received_amount - i.expected_amount")} as difference_amount_total,
            ${sum(`i.commission_type='bonus' and ${live}`, "i.expected_amount")} as bonus_expected_total,
            ${sum("i.commission_type='estorno' and i.status <> 'Cancelado'", "i.expected_amount")} as reversal_amount_total
       from green.commission_installments i
       join green.sales s on s.id=i.sale_id
       join green.clients c on c.id=s.client_id
       left join green.leads l on l.id=s.lead_id and not l.deleted
      where not i.deleted${w.and()}`,
    w.params,
  ))!;
}

// ---- Baixa, cancelamento, estorno e ajuste ----

const lockInstallment = (db: Db, id: number) => db.one("select * from green.commission_installments where id=$1 and not deleted for update", [id]);

export async function registerPayment(database: Db, input: Input, userId: number): Promise<void> {
  const id = toInt(input.id);
  const amount = parseMoney(input.received_amount);
  if (amount === null || new Decimal(amount).lte(0)) throw new BusinessError("Valor recebido deve ser maior que zero.");
  const paidAt = parseDateTimeInput(input.paid_at);
  if (!paidAt) throw new BusinessError("Informe a data de pagamento.");

  await database.tx(async (db) => {
    // A trava evita que duas baixas simultâneas percam um dos valores.
    const row = await lockInstallment(db, id);
    if (!row || ["Cancelado", "Estornado"].includes(row.status)) throw new BusinessError("Nao foi possivel registrar a baixa.");
    const before = await getInstallment(db, id);
    const total = new Decimal(row.received_amount).plus(round(amount));
    await db.update("commission_installments", id, {
      received_amount: total.toFixed(2),
      paid_at: paidAt,
      payment_method: text(input.payment_method),
      notes: text(input.notes),
      status: paymentStatus(total, row.expected_amount),
      updated_by: userId,
    });
    const after = await getInstallment(db, id);
    await audit(db, "commission", id, "commission_paid", before, after, userId);
    if (after?.lead_id) {
      await addSystemInteraction(db, after.lead_id, "Baixa de comissão",
        `Baixa de comissão registrada. Recebido: R$ ${formatNumber(after.received_amount)}. Esperado: R$ ${formatNumber(after.expected_amount)}.`, userId);
    }
  });
}

export async function cancelInstallment(database: Db, id: number, notes: unknown, userId: number): Promise<void> {
  await database.tx(async (db) => {
    if (!(await lockInstallment(db, id))) throw notFound("Parcela inválida.");
    // O PHP gravava observação vazia ao cancelar pela lista; aqui a existente é mantida.
    await db.update("commission_installments", id, { status: "Cancelado", notes: text(notes) ?? undefined, updated_by: userId });
    await audit(db, "commission", id, "commission_cancelled", null, null, userId);
  });
}

export async function reverseInstallment(database: Db, id: number, notesInput: unknown, userId: number): Promise<void> {
  const notes = String(notesInput ?? "").trim();
  if (!notes) throw new BusinessError("Informe a justificativa do estorno.");
  await database.tx(async (db) => {
    if (!(await lockInstallment(db, id))) throw new BusinessError("Parcela inválida.");
    const before = await getInstallment(db, id);
    await db.update("commission_installments", id, { status: "Estornado", notes, updated_by: userId });
    await audit(db, "commission", id, "commission_reversed", before, await getInstallment(db, id), userId);
  });
}

export async function createAdjustment(database: Db, input: Input, userId: number): Promise<number> {
  const saleId = toInt(input.sale_id);
  const amount = parseMoney(input.amount);
  if (!saleId || amount === null) throw new BusinessError("Informe a venda e o valor do ajuste.");
  const notes = String(input.notes ?? "").trim();
  if (!notes) throw new BusinessError("A justificativa do ajuste é obrigatória.");
  return database.tx(async (db) => {
    const sale = await db.one("select * from green.sales where id=$1 and not deleted for update", [saleId]);
    if (!sale) throw new BusinessError("Não foi possível criar o ajuste.");
    const now = competence(await today(db));
    const month = toInt(input.due_month) || now.due_month;
    const year = toInt(input.due_year) || now.due_year;
    if (month < 1 || month > 12 || year < 2000 || year > 9999) throw new BusinessError("Competência inválida.");
    const last = await db.one("select coalesce(max(installment_no), 0) as n from green.commission_installments where sale_id=$1 and not deleted", [saleId]);
    const id = await db.insert("commission_installments", {
      sale_id: saleId,
      installment_no: Number(last!.n) + 1,
      installment_label: "Ajuste manual",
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
    return id;
  });
}
