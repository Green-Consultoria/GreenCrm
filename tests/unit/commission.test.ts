import { describe, expect, it } from "vitest";
import {
  addMonths, distributeMultiplier, modalRatesFromMultiplier, multiplierPercent, multiplierText, paymentStatus, round, sanitizeSchedule,
} from "@green/domain";

describe("comissão · regras puras", () => {
  it("distribui o multiplicador como a semente do PHP", () => {
    const rates = (v: number) => distributeMultiplier(v).map((r) => Number(r.commission_rate));
    expect(rates(2.8)).toEqual([1, 1, 0.5, 0.3]);
    expect(rates(3.5)).toEqual([1, 1, 0.5, 0.5, 0.5]);
    expect(rates(0.9)).toEqual([0.9]);
  });

  it("o modal manual junta a sobra de até 100% numa única parcela", () => {
    expect(modalRatesFromMultiplier("2,8")).toEqual([1, 1, 0.8]);
    expect(modalRatesFromMultiplier("3")).toEqual([1, 1, 1]);
    expect(modalRatesFromMultiplier("3,5")).toEqual([1, 1, 0.5, 0.5, 0.5]);
    expect(modalRatesFromMultiplier("")).toEqual([]);
  });

  it("vencimento transborda o fim do mês como strtotime", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-03-03");
    expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonths("2026-11-30", 3)).toBe("2027-03-02");
    expect(addMonths("2028-01-31", 1)).toBe("2028-03-02");
  });

  it("arredonda meio centavo afastando de zero", () => {
    expect(round("1000.00").times("0.125").toFixed(2)).toBe("125.00");
    expect(round("1.005").toFixed(2)).toBe("1.01");
    expect(round("-1.005").toFixed(2)).toBe("-1.01");
  });

  it("classifica a baixa com tolerância de um centavo", () => {
    expect(paymentStatus("99.99", "100")).toBe("Recebido");
    expect(paymentStatus("100.01", "100")).toBe("Recebido");
    expect(paymentStatus("100.02", "100")).toBe("Divergente");
    expect(paymentStatus("50", "100")).toBe("Parcial");
    expect(paymentStatus("10", "0")).toBe("Divergente");
  });

  it("saneia a agenda manual", () => {
    const items = sanitizeSchedule(
      [
        { commission_rate: "0,5", due_month: 13, due_year: 2026 },
        { commission_rate: "", expected_amount: "" },
        { commission_rate: "1", commission_type: "outro" },
        { expected_amount: "R$ 1.234,50", commission_type: "bonus", due_month: 2, due_year: 2027, installment_no: 7 },
      ],
      "2026-12-12",
    );
    expect(items).toMatchObject([
      { installment_no: 1, commission_type: "comissao", due_month: 12, due_year: 2026, commission_rate: "1" },
      { installment_no: 7, commission_type: "bonus", due_month: 2, due_year: 2027, expected_amount: "1234.50" },
    ]);
  });

  it("formata multiplicadores", () => {
    expect(multiplierText("2.8000")).toBe("2,8");
    expect(multiplierText("3")).toBe("3");
    expect(multiplierPercent("3.5000")).toBe("350%");
    expect(multiplierPercent("0.125")).toBe("12,5%");
    expect(multiplierPercent(null)).toBe("-");
  });
});
