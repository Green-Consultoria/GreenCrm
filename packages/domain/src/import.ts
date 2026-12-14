/** Porte da prévia de Green_imports: planilha "CRM Vendidos" lida por posição de coluna. */
import { Decimal } from "decimal.js";
import { round, type ScheduleItem } from "./commission";
import { asciiKey, normalizeDocument, normalizeOperator, normalizePlan, parseDate, parseMoney, type DocumentType } from "./normalize";

export interface PreviewRow {
  line: number;
  client: string;
  document: { documentType: DocumentType; documentNumber: string };
  operator_original: string;
  operator_normalized: string;
  plan_original: string;
  plan_normalized: string;
  sale_value: string | null;
  sale_date: string | null;
  implantation_date: string | null;
  fidelity_until: string | null;
  commission_total: string | null;
  bonus_amount: string | null;
  legacy_total: string | null;
  schedule: ScheduleItem[];
  total_expected_calculated: string;
  difference: string | null;
  action: "Erro" | "Criar venda";
  errors: string[];
  warnings: string[];
  raw: string[];
}

export const IMPORT_MONTHS = ["JANEIRO", "FEVEREIRO", "MARCO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];

/** Letra da coluna → índice (A=0 … AI=34). */
export const columnIndex = (column: string) => [...column].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;

/** "350%" → 3,5; "3,5" → 3,5. */
export function parseRate(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const number = parseMoney(text.replaceAll("%", ""));
  if (number === null) return null;
  return text.includes("%") ? new Decimal(number).div(100).toString() : number;
}

const money = (value: unknown) => {
  const parsed = parseMoney(value);
  return parsed === null ? null : round(parsed).toFixed(2);
};

function planNotStandardized(original: string, normalized: string) {
  const key = asciiKey(normalized);
  return asciiKey(original) === key && !["PRATA", "PRATA PRO"].includes(key);
}

export function previewRow(row: string[], line: number, today: string): PreviewRow {
  const cell = (column: string) => String(row[columnIndex(column)] ?? "");
  const client = cell("A").trim();
  const document = normalizeDocument(cell("B"));
  const saleDate = parseDate(cell("C"));
  const operatorOriginal = cell("D").trim();
  const planOriginal = cell("E").trim();
  const planNormalized = normalizePlan(planOriginal);
  const saleValue = money(cell("F"));
  const implantationDate = parseDate(cell("G"));
  const fidelityUntil = parseDate(cell("H"));
  const commissionTotal = parseRate(cell("I"));
  const bonusAmount = money(cell("J"));
  const legacyTotal = money(cell("AI"));

  const errors: string[] = [];
  const warnings: string[] = [];
  if (!client) errors.push("CLIENTE vazio");
  if (!saleDate) errors.push("DATA VENDA invalida");
  if (saleValue === null || new Decimal(saleValue).lte(0)) errors.push("VALOR VENDA invalido");
  if (!operatorOriginal) errors.push("OPERADORA vazia");
  if (!document.documentNumber) warnings.push("CPF/CNPJ vazio");
  if (!implantationDate) warnings.push(cell("G").trim() === "" ? "Implantacao vazia" : "Implantacao invalida");
  if (!fidelityUntil) warnings.push(cell("H").trim() === "" ? "Fidelidade vazia" : "Fidelidade invalida");
  if (planOriginal && planNotStandardized(planOriginal, planNormalized)) warnings.push("Plano nao padronizado");

  const dueYear = Number((saleDate ?? today).slice(0, 4));
  const schedule: ScheduleItem[] = [];
  let sumRates = new Decimal(0);
  let totalExpected = new Decimal(0);
  let installment = 1;

  IMPORT_MONTHS.forEach((monthName, index) => {
    // Pares (percentual, valor) a partir da coluna K.
    const rateText = String(row[10 + index * 2] ?? "");
    const amountText = String(row[11 + index * 2] ?? "");
    const hasRate = rateText.trim() !== "";
    const hasLegacy = amountText.trim() !== "";
    const rate = parseRate(rateText);
    const legacyAmount = money(amountText);
    if (hasRate && rate === null) warnings.push(`Percentual de ${monthName} invalido`);
    if (hasLegacy && legacyAmount === null) warnings.push(`Valor mensal de ${monthName} invalido`);
    if (hasLegacy && rate === null) warnings.push(`Valor mensal preenchido sem percentual em ${monthName}`);
    if (rate !== null && !hasLegacy) warnings.push(`Percentual preenchido sem valor mensal em ${monthName}`);
    if (rate === null && legacyAmount === null) return;

    const expected = rate !== null && saleValue !== null ? round(new Decimal(saleValue).times(rate)) : new Decimal(0);
    schedule.push({
      installment_no: installment++,
      due_month: index + 1,
      due_year: dueYear,
      commission_type: "comissao",
      commission_rate: rate,
      expected_amount: expected.toFixed(2),
      legacy_rate: rate,
      legacy_amount: legacyAmount,
      legacy_month_name: monthName,
      notes: "Importacao Excel CRM Vendidos",
    });
    sumRates = sumRates.plus(rate ?? 0);
    totalExpected = totalExpected.plus(expected);
  });

  if (bonusAmount !== null && new Decimal(bonusAmount).gt(0)) {
    schedule.push({
      installment_no: installment++,
      due_month: Number((saleDate ?? today).slice(5, 7)),
      due_year: dueYear,
      commission_type: "bonus",
      commission_rate: null,
      expected_amount: bonusAmount,
      legacy_rate: null,
      legacy_amount: null,
      legacy_month_name: "BONUS",
      notes: "Bonus importado do Excel CRM Vendidos",
    });
    totalExpected = totalExpected.plus(bonusAmount);
  }

  if (commissionTotal !== null && new Decimal(commissionTotal).minus(sumRates).abs().gt("0.01")) {
    warnings.push("Comissao total divergente da soma dos percentuais");
  }
  const difference = legacyTotal === null ? null : round(new Decimal(legacyTotal).minus(totalExpected));
  if (difference && difference.abs().gt("0.01")) warnings.push("Total legado diferente do total calculado");

  return {
    line,
    client,
    document,
    operator_original: operatorOriginal,
    operator_normalized: normalizeOperator(operatorOriginal),
    plan_original: planOriginal,
    plan_normalized: planNormalized,
    sale_value: saleValue,
    sale_date: saleDate,
    implantation_date: implantationDate,
    fidelity_until: fidelityUntil,
    commission_total: commissionTotal,
    bonus_amount: bonusAmount,
    legacy_total: legacyTotal,
    schedule,
    total_expected_calculated: round(totalExpected).toFixed(2),
    difference: difference?.toFixed(2) ?? null,
    action: errors.length ? "Erro" : "Criar venda",
    errors,
    warnings: [...new Set(warnings)],
    raw: row,
  };
}

export interface ImportMonthTotal {
  year: number;
  month: number;
  installments: number;
  /** Comissão calculada pelos percentuais. */
  commission: string;
  /** O que a própria planilha informa na coluna do mês. */
  sheet: string;
  /** Planilha menos calculado. */
  difference: string;
  bonus: string;
}

export interface ImportTotals {
  months: ImportMonthTotal[];
  rows: number;
  sale_value: string;
  commission: string;
  bonus: string;
  expected: string;
  /** Soma da coluna AI (total informado por linha). */
  legacy_total: string;
}

/** G35 · conciliação: o que as linhas sem erro geram, mês a mês. Segue a mesma regra de gravação das parcelas. */
export function importTotals(rows: PreviewRow[]): ImportTotals {
  const months = new Map<string, { year: number; month: number; installments: number; commission: Decimal; sheet: Decimal; bonus: Decimal }>();
  const valid = rows.filter((row) => !row.errors.length);
  let saleValue = new Decimal(0);
  let legacyTotal = new Decimal(0);
  for (const row of valid) {
    saleValue = saleValue.plus(row.sale_value ?? 0);
    legacyTotal = legacyTotal.plus(row.legacy_total ?? 0);
    for (const item of row.schedule) {
      const expected = new Decimal(item.expected_amount ?? 0);
      const legacy = item.legacy_amount ?? null;
      if (expected.lte(0) && legacy === null) continue;
      const year = Number(item.due_year);
      const month = Number(item.due_month);
      const key = `${year}-${String(month).padStart(2, "0")}`;
      const total = months.get(key) ?? { year, month, installments: 0, commission: new Decimal(0), sheet: new Decimal(0), bonus: new Decimal(0) };
      total.installments++;
      if (item.commission_type === "bonus") total.bonus = total.bonus.plus(expected);
      else {
        total.commission = total.commission.plus(expected);
        total.sheet = total.sheet.plus(legacy ?? 0);
      }
      months.set(key, total);
    }
  }
  const ordered = [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, total]) => total);
  const commission = ordered.reduce((sum, m) => sum.plus(m.commission), new Decimal(0));
  const bonus = ordered.reduce((sum, m) => sum.plus(m.bonus), new Decimal(0));
  return {
    months: ordered.map((m) => ({
      year: m.year, month: m.month, installments: m.installments, commission: m.commission.toFixed(2), sheet: m.sheet.toFixed(2),
      difference: m.sheet.minus(m.commission).toFixed(2), bonus: m.bonus.toFixed(2),
    })),
    rows: valid.length,
    sale_value: saleValue.toFixed(2),
    commission: commission.toFixed(2),
    bonus: bonus.toFixed(2),
    expected: commission.plus(bonus).toFixed(2),
    legacy_total: legacyTotal.toFixed(2),
  };
}

/** A primeira linha é o cabeçalho; linhas vazias são ignoradas mas contam na numeração. */
export function buildPreview(rows: string[][], today: string): PreviewRow[] {
  return rows.slice(1).flatMap((row, i) => (row.every((v) => String(v ?? "").trim() === "") ? [] : [previewRow(row, i + 2, today)]));
}
