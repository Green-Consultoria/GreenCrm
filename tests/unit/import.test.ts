import { describe, expect, it } from "vitest";
import { buildPreview, parseRate } from "@green/domain";
import { HEADER, sheetRow } from "../support/sheets";

const table = (...rows: ReturnType<typeof sheetRow>[]) => [HEADER, ...rows].map((row) => row.map(String));

describe("prévia da importação (Green_imports::_preview_row)", () => {
  it("monta a agenda pelas colunas de mês e o bônus no mês da venda", () => {
    const [row] = buildPreview(
      table(sheetRow({
        client: "Cliente Sintético", document: "123.456.789-09", saleDate: "15/03/2026", operator: "aml", plan: "prata", value: "R$ 1.000,00",
        implantation: "01/04/2026", fidelity: "01/04/2027", total: "180%", bonus: "50,00",
        months: { 4: ["100%", "1.000,00"], 5: ["80%", "800,00"] }, legacyTotal: "1.850,00",
      })),
      "2026-12-12",
    );
    expect(row).toMatchObject({
      line: 2, operator_normalized: "AMIL", plan_normalized: "PRATA", sale_value: "1000.00", sale_date: "2026-03-15", commission_total: "1.8",
      total_expected_calculated: "1850.00", difference: "0.00", action: "Criar venda", errors: [], warnings: [],
    });
    expect(row!.schedule.map((i) => [i.commission_type, i.due_month, i.due_year, i.expected_amount, i.legacy_month_name])).toEqual([
      ["comissao", 4, 2026, "1000.00", "ABRIL"],
      ["comissao", 5, 2026, "800.00", "MAIO"],
      ["bonus", 3, 2026, "50.00", "BONUS"],
    ]);
  });

  it("separa erros bloqueantes de avisos e ignora linhas vazias sem renumerar", () => {
    const rows = buildPreview(
      table(sheetRow({}), sheetRow({ plan: "s750", value: "0", total: "1", months: { 1: ["", "100"] }, legacyTotal: "10" })),
      "2026-12-12",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.line).toBe(3);
    expect(rows[0]!.errors).toEqual(["CLIENTE vazio", "DATA VENDA invalida", "VALOR VENDA invalido", "OPERADORA vazia"]);
    expect(rows[0]!.warnings).toEqual(expect.arrayContaining([
      "CPF/CNPJ vazio", "Implantacao vazia", "Fidelidade vazia", "Plano nao padronizado", "Valor mensal preenchido sem percentual em JANEIRO",
      "Comissao total divergente da soma dos percentuais", "Total legado diferente do total calculado",
    ]));
  });

  it("converte percentuais como o _rate_to_float", () => {
    expect([parseRate("350%"), parseRate("3,5"), parseRate("0.5"), parseRate(""), parseRate("abc")]).toEqual(["3.5", "3.5", "0.5", null, null]);
  });
});
