import { Decimal } from "decimal.js";
import { parseMoney, toInt } from "./normalize";

/** round() do PHP: metade afasta de zero. */
export const round = (value: Decimal.Value, places = 2): Decimal => new Decimal(value).toDecimalPlaces(places, Decimal.ROUND_HALF_UP);

export interface RuleInstallmentTemplate {
  installment_no: number;
  installment_label: string;
  commission_rate: string;
  due_offset_months: number;
}

/** green_crm_distribute_multiplier: 2 primeiras parcelas até 1,0; o restante em blocos de 0,5. */
export function distributeMultiplier(total: Decimal.Value): RuleInstallmentTemplate[] {
  let remaining = Decimal.max(0, round(total, 4));
  const rates: Decimal[] = [];
  while (remaining.gt("0.0001") && rates.length < 2) {
    const chunk = Decimal.min(1, remaining);
    rates.push(round(chunk, 4));
    remaining = round(remaining.minus(chunk), 4);
  }
  while (remaining.gt("0.0001")) {
    const chunk = remaining.gt("0.5") ? new Decimal("0.5") : remaining;
    rates.push(round(chunk, 4));
    remaining = round(remaining.minus(chunk), 4);
  }
  return rates.map((rate, i) => ({ installment_no: i + 1, installment_label: `${i + 1}ª`, commission_rate: rate.toFixed(4), due_offset_months: i }));
}

/**
 * ratesFromMultiplier do modal "Gerar comissões" (difere da semente de grades: até 1,0 de sobra
 * vira uma única parcela). Ex.: 2,8 → 1; 1; 0,8. 3,5 → 1; 1; 0,5; 0,5; 0,5.
 */
export function modalRatesFromMultiplier(multiplier: unknown): number[] {
  const two = (v: Decimal) => round(v, 2);
  let remaining = Decimal.max(0, new Decimal(parseMoney(multiplier) ?? 0));
  const rates: number[] = [];
  while (remaining.gt("0.0001") && rates.length < 2) {
    const chunk = Decimal.min(1, remaining);
    rates.push(chunk.toNumber());
    remaining = two(remaining.minus(chunk));
  }
  if (remaining.gt(1)) {
    while (remaining.gt("0.0001")) {
      const chunk = remaining.gt("0.5") ? new Decimal("0.5") : remaining;
      rates.push(two(chunk).toNumber());
      remaining = two(remaining.minus(chunk));
    }
  } else if (remaining.gt("0.0001")) {
    rates.push(two(remaining).toNumber());
  }
  return rates;
}

/** strtotime("+N month"): o dia que não existe transborda (31/01 + 1 mês = 03/03). */
export function addMonths(isoDate: string, offset: number): string {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1 + offset, day)).toISOString().slice(0, 10);
}

export function competence(isoDate: string): { due_month: number; due_year: number } {
  return { due_month: Number(isoDate.slice(5, 7)), due_year: Number(isoDate.slice(0, 4)) };
}

/** Situação após uma baixa (mark_as_paid). Valores já somados. */
export function paymentStatus(totalReceived: Decimal.Value, expected: Decimal.Value): "Recebido" | "Divergente" | "Parcial" {
  const total = new Decimal(totalReceived);
  const due = new Decimal(expected);
  if (due.gt(0) && total.minus(due).abs().lte("0.01")) return "Recebido";
  return total.gt(due.plus("0.01")) ? "Divergente" : "Parcial";
}

export const COMMISSION_TYPES = ["comissao", "bonus", "ajuste", "estorno"] as const;
export type CommissionType = (typeof COMMISSION_TYPES)[number];
export const validCommissionType = (value: unknown): CommissionType =>
  COMMISSION_TYPES.includes(value as CommissionType) ? (value as CommissionType) : "comissao";

export interface ScheduleItem {
  installment_no: number;
  commission_type: CommissionType;
  due_month: number;
  due_year: number;
  commission_rate: string | null;
  expected_amount: string | null;
  notes: string | null;
  installment_label?: string | null;
  commission_rule_id?: number | null;
  legacy_rate?: string | null;
  legacy_amount?: string | null;
  legacy_month_name?: string | null;
}

/** _sanitize_schedule da geração manual. `today` = AAAA-MM-DD no fuso do sistema. */
export function sanitizeSchedule(items: unknown, today: string): ScheduleItem[] {
  if (!Array.isArray(items)) return [];
  const now = competence(today);
  const result: ScheduleItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const rate = parseMoney(item.commission_rate);
    const expected = parseMoney(item.expected_amount);
    if (rate === null && expected === null) continue;
    const month = item.due_month === undefined || item.due_month === null ? now.due_month : toInt(item.due_month);
    const year = item.due_year === undefined || item.due_year === null ? now.due_year : toInt(item.due_year);
    if (month < 1 || month > 12 || year < 2000) continue;
    result.push({
      installment_no: item.installment_no === undefined || item.installment_no === null ? result.length + 1 : toInt(item.installment_no),
      commission_type: validCommissionType(item.commission_type ?? "comissao"),
      due_month: month,
      due_year: year,
      commission_rate: rate,
      expected_amount: expected,
      notes: item.notes === undefined || item.notes === null ? null : String(item.notes),
    });
  }
  return result;
}

/** "3,5" → 350%. Mesmo texto do _multiplier_label das regras. */
export function multiplierPercent(multiplier: unknown): string {
  if (multiplier === null || multiplier === undefined || multiplier === "") return "-";
  const text = new Decimal(multiplier as Decimal.Value).times(100).toFixed(2, Decimal.ROUND_HALF_UP);
  const [int, dec] = text.split(".") as [string, string];
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimals = dec.replace(/0+$/, "");
  return `${grouped}${decimals ? `,${decimals}` : ""}%`;
}

/** rtrim(rtrim(number_format(v, 4, ",", "."), "0"), ",") usado na mensagem da venda. */
export function multiplierText(multiplier: Decimal.Value): string {
  const [int, dec] = new Decimal(multiplier).toFixed(4, Decimal.ROUND_HALF_UP).split(".") as [string, string];
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimals = dec.replace(/0+$/, "");
  return decimals ? `${grouped},${decimals}` : grouped;
}
