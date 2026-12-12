import { Decimal } from "decimal.js";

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
